//! Device authentication stays in Core. A grant binds one credential to one
//! HTTPS origin, trust policy and vault. Callers supply only vault-relative paths.
use base64::{engine::general_purpose::STANDARD, Engine};
use rustls::{
    client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
    crypto::{ring::default_provider, verify_tls12_signature, verify_tls13_signature},
    pki_types::{CertificateDer, ServerName, UnixTime},
    DigitallySignedStruct, Error, SignatureScheme,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    convert::Infallible,
    future::Future,
    pin::Pin,
    sync::{Arc, Mutex},
    task::{Context, Poll},
    time::{Duration, Instant},
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use uuid::Uuid;

/// A connection on which nothing moves for this long is dead (NO-476).
const IDLE: Duration = Duration::from_secs(90);
/// The whole of a small request; a file may take up to `TRANSFER` while it moves.
const TOTAL: Duration = Duration::from_secs(90);
const TRANSFER: Duration = Duration::from_secs(60 * 60);
/// The largest file a device reads. Sync refuses to send a larger one (`MAX_FILE` in main.js).
const MAX_FILE: usize = 64 * 1024 * 1024;

#[derive(Debug)]
struct Leaf(String);

impl ServerCertVerifier for Leaf {
    fn verify_server_cert(
        &self,
        leaf: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        if format!("{:x}", Sha256::digest(leaf.as_ref())) != self.0 {
            return Err(Error::General("Server certificate changed".into()));
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls12_signature(
            msg,
            cert,
            sig,
            &default_provider().signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        verify_tls13_signature(
            msg,
            cert,
            sig,
            &default_provider().signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// Probe only: accepts any certificate and remembers its SHA-256, so the user
/// can compare it with the server's. Nothing secret is sent over it.
#[derive(Debug)]
struct Capture(Arc<Mutex<Option<String>>>);

impl ServerCertVerifier for Capture {
    fn verify_server_cert(
        &self,
        leaf: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        *self.0.lock().unwrap() = Some(format!("{:x}", Sha256::digest(leaf.as_ref())));
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        Leaf(String::new()).verify_tls12_signature(msg, cert, sig)
    }

    fn verify_tls13_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        sig: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        Leaf(String::new()).verify_tls13_signature(msg, cert, sig)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        Leaf(String::new()).supported_verify_schemes()
    }
}

/// A Cloudflare Access service token, sent on every request when the server
/// sits behind Access. Kept with the device credential.
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Access {
    id: String,
    secret: String,
}

fn header(value: &str) -> Result<reqwest::header::HeaderValue, String> {
    if value.is_empty() || value.len() > 512 || !value.bytes().all(|b| b.is_ascii_graphic()) {
        return Err("Invalid Cloudflare Access token".into());
    }
    let mut value =
        reqwest::header::HeaderValue::from_str(value).map_err(|_| "Invalid Cloudflare Access token")?;
    value.set_sensitive(true);
    Ok(value)
}

fn builder(access: Option<&Access>) -> Result<reqwest::ClientBuilder, String> {
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert(
        "x-notible-protocol",
        reqwest::header::HeaderValue::from_static("1"),
    );
    if let Some(access) = access {
        headers.insert("cf-access-client-id", header(&access.id)?);
        headers.insert("cf-access-client-secret", header(&access.secret)?);
    }
    Ok(reqwest::Client::builder()
        .user_agent(concat!("Notible/", env!("CARGO_PKG_VERSION")))
        .default_headers(headers)
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(TOTAL))
}

fn tls(verifier: Arc<dyn ServerCertVerifier>) -> Result<rustls::ClientConfig, String> {
    Ok(
        rustls::ClientConfig::builder_with_provider(default_provider().into())
            .with_safe_default_protocol_versions()
            .map_err(|e| e.to_string())?
            .dangerous()
            .with_custom_certificate_verifier(verifier)
            .with_no_client_auth(),
    )
}

fn pin_hex(pin: &str) -> Result<String, String> {
    let hex = pin
        .trim_start_matches("sha256:")
        .replace(':', "")
        .to_ascii_lowercase();
    if hex.len() != 64 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Expected SHA-256 certificate fingerprint".into());
    }
    Ok(hex)
}

/// `AB:CD:…`, the way the server's log and admin page print it.
fn display(hex: &str) -> String {
    hex.as_bytes()
        .chunks(2)
        .map(|pair| String::from_utf8_lossy(pair).to_ascii_uppercase())
        .collect::<Vec<_>>()
        .join(":")
}

fn client(pin: Option<&str>, access: Option<&Access>) -> Result<reqwest::Client, String> {
    let mut builder = builder(access)?;
    if let Some(pin) = pin {
        builder = builder.use_preconfigured_tls(tls(Arc::new(Leaf(pin_hex(pin)?)))?);
    }
    builder.build().map_err(|e| e.to_string())
}

/// A stable code first, for the app to translate: `certificate-changed`,
/// `certificate-untrusted` or `unreachable`, then the detail.
fn failure(error: &reqwest::Error) -> String {
    let mut chain = Vec::new();
    let mut source: Option<&dyn std::error::Error> = Some(error);
    while let Some(e) = source {
        chain.push(e.to_string());
        source = e.source();
    }
    let text = chain.join(": ");
    if text.contains("Server certificate changed") {
        "certificate-changed".into()
    } else if text.contains("certificate") || text.contains("UnknownIssuer") {
        format!("certificate-untrusted: {text}")
    } else {
        format!("unreachable: {text}")
    }
}

fn origin_url(input: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(input).map_err(|e| e.to_string())?;
    if url.scheme() != "https"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Expected HTTPS server origin".into());
    }
    Ok(url.origin().ascii_serialization())
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Credential {
    origin: String,
    pin: Option<String>,
    vault: String,
    token: String,
    #[serde(default)]
    access: Option<Access>,
}

fn stored(id: &str) -> Result<Credential, String> {
    serde_json::from_str(&entry(id)?.get_password().map_err(|e| e.to_string())?)
        .map_err(|_| "Invalid sync credential".into())
}

fn server_info(bytes: &[u8]) -> Value {
    let raw: Value = serde_json::from_slice(bytes).unwrap_or(Value::Null);
    let text = |key: &str| {
        raw[key]
            .as_str()
            .map(|s| s.chars().filter(|c| !c.is_control()).take(80).collect::<String>())
    };
    if text("version").is_none() {
        return Value::Null;
    }
    json!({
        "name": text("name"),
        "version": text("version"),
        "clientVersion": env!("CARGO_PKG_VERSION"),
        "features": raw["features"].as_array().into_iter().flatten()
            .filter_map(Value::as_str)
            .filter(|s| !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
            .take(64).collect::<Vec<_>>(),
        "protocol": {"min": raw["protocol"]["min"].as_u64(), "max": raw["protocol"]["max"].as_u64()},
        "onboarded": raw["onboarded"].as_bool(),
    })
}

/// NO-383: what is at this address, before anything secret is sent. A
/// certificate a trusted authority vouches for needs no pin. Otherwise the
/// certificate's SHA-256 comes back for the user to compare with the
/// server's, and the probe that saw it carried no token and no Access secret.
#[tauri::command]
pub async fn sync_probe(origin: String, access: Option<Access>) -> Result<Value, String> {
    let origin = origin_url(&origin)?;
    let info = format!("{origin}/v1/info");
    match client(None, access.as_ref())?.get(&info).send().await {
        Ok(response) => {
            let status = response.status().as_u16();
            let info = server_info(&bounded(response, 16384).await?);
            return Ok(json!({"origin":origin,"trusted":true,"fingerprint":null,"status":status,"info":info}));
        }
        Err(error) => {
            let reason = failure(&error);
            if !reason.starts_with("certificate") {
                return Err(reason);
            }
        }
    }
    let seen = Arc::new(Mutex::new(None));
    let http = builder(None)?
        .use_preconfigured_tls(tls(Arc::new(Capture(seen.clone())))?)
        .build()
        .map_err(|e| e.to_string())?;
    let response = http.get(&info).send().await.map_err(|e| failure(&e))?;
    let status = response.status().as_u16();
    let info = server_info(&bounded(response, 16384).await?);
    let hex = seen.lock().unwrap().take().ok_or("certificate-untrusted")?;
    Ok(json!({"origin":origin,"trusted":false,"fingerprint":display(&hex),"status":status,"info":info}))
}

fn entry(id: &str) -> Result<keyring::Entry, String> {
    let id = Uuid::parse_str(id).map_err(|e| e.to_string())?;
    keyring::Entry::new(
        &crate::sandbox::keyring_service("com.notible.sync.server"),
        &id.to_string(),
    )
    .map_err(|e| e.to_string())
}

/// A request body that notes when the connection last took a piece of it.
struct Upload {
    data: bytes::Bytes,
    moved: Arc<Mutex<Instant>>,
}

impl http_body::Body for Upload {
    type Data = bytes::Bytes;
    type Error = Infallible;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<http_body::Frame<bytes::Bytes>, Infallible>>> {
        *self.moved.lock().unwrap() = Instant::now();
        if self.data.is_empty() {
            return Poll::Ready(None);
        }
        let size = self.data.len().min(16 * 1024);
        Poll::Ready(Some(Ok(http_body::Frame::data(self.data.split_to(size)))))
    }

    fn is_end_stream(&self) -> bool {
        self.data.is_empty()
    }

    fn size_hint(&self) -> http_body::SizeHint {
        http_body::SizeHint::with_exact(self.data.len() as u64)
    }
}

fn stalled(idle: Duration) -> String {
    format!("unreachable: nothing moved for {} s", idle.as_secs())
}

/// Sends `data` and waits for the answer's head. Gives up when nothing has moved for `idle`,
/// not after a total time: a slow line may need minutes for a large workspace.
async fn send(req: reqwest::RequestBuilder, data: Option<Vec<u8>>, idle: Duration) -> Result<reqwest::Response, String> {
    let moved = Arc::new(Mutex::new(Instant::now()));
    let req = match data {
        Some(data) => req.body(reqwest::Body::wrap(Upload { data: data.into(), moved: moved.clone() })),
        None => req,
    };
    let mut answer = std::pin::pin!(req.send());
    loop {
        let until = *moved.lock().unwrap() + idle;
        match tokio::time::timeout_at(until.into(), answer.as_mut()).await {
            Ok(result) => return result.map_err(|e| failure(&e)),
            Err(_) if moved.lock().unwrap().elapsed() >= idle => return Err(stalled(idle)),
            Err(_) => {}
        }
    }
}

async fn bounded(response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    read(response, limit, IDLE).await
}

async fn read(mut response: reqwest::Response, limit: usize, idle: Duration) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    while let Some(chunk) = tokio::time::timeout(idle, response.chunk())
        .await
        .map_err(|_| stalled(idle))?
        .map_err(|e| e.to_string())?
    {
        if bytes.len() + chunk.len() > limit {
            return Err("Sync response too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn sync_pair(
    app: tauri::AppHandle,
    origin: String,
    pin: Option<String>,
    code: String,
    name: String,
    access: Option<Access>,
) -> Result<Value, String> {
    let origin = origin_url(&origin)?;
    let pin = pin.map(|p| pin_hex(&p)).transpose()?;
    let http = client(pin.as_deref(), access.as_ref())?;
    let approved = crate::sandbox::dialog_answer("Notible Sync").unwrap_or_else(|| {
        let trust = match pin.as_deref() {
            Some(hex) => format!("Certificate SHA-256 (compare it with the server's):\n{}", display(hex)),
            None => "Certificate checked by a trusted authority.".into(),
        };
        app.dialog()
            .message(format!("Pair this device with the Notible server at\n{origin}?\n\n{trust}"))
            .title("Notible Sync")
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show()
    });
    if !approved {
        return Err("Cancelled".into());
    }
    let response = http
        .post(format!("{origin}/v1/pair"))
        .json(&json!({"code":code,"name":name}))
        .send()
        .await
        .map_err(|e| failure(&e))?;
    if !response.status().is_success() {
        let status = response.status().as_u16();
        let body: Value = serde_json::from_slice(&bounded(response, 16384).await.unwrap_or_default())
            .unwrap_or(Value::Null);
        let reason: String = body["error"].as_str().unwrap_or("").chars().take(200).collect();
        return Err(format!("pair-failed: {status} {reason}"));
    }
    #[derive(serde::Deserialize)]
    struct Pair {
        device: String,
        vault: String,
        token: String,
    }
    let Pair {
        device,
        vault,
        token,
    } = serde_json::from_slice(&bounded(response, 16384).await?)
        .map_err(|_| "Invalid pair response")?;
    if !token.starts_with("nts_d_") || !identifier(&vault) || !identifier(&device) {
        return Err("Invalid device credential".into());
    }
    let id = Uuid::new_v4().to_string();
    let result = json!({"id":id,"vault":vault,"device":device});
    let secret = Credential {
        origin,
        pin,
        vault,
        token,
        access,
    };
    entry(&id)?
        .set_password(&serde_json::to_string(&secret).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    Ok(result)
}

fn identifier(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 200
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn route(method: &str, path: &str) -> bool {
    let endpoint = path.split('?').next().unwrap_or("");
    match (method, endpoint) {
        ("GET", "blobs" | "changes") | ("POST", "leases") => true,
        ("DELETE", p) if p.starts_with("leases/") => identifier(&p[7..]),
        ("GET" | "PUT" | "DELETE", p) if p.starts_with("blobs/") => p[6..].split('/').all(|part| {
            !part.is_empty()
                && part != "."
                && !part.contains("..")
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        }),
        _ => false,
    }
}

#[tauri::command]
pub async fn sync_request(
    id: String,
    method: String,
    path: String,
    data: Option<String>,
    revision: Option<String>,
) -> Result<Value, String> {
    if !route(&method, &path) {
        return Err("Invalid sync route".into());
    }
    let secret = stored(&id)?;
    let mut req = client(secret.pin.as_deref(), secret.access.as_ref())?
        .request(
            method.parse().map_err(|_| "Invalid method")?,
            format!("{}/v1/vaults/{}/{}", secret.origin, secret.vault, path),
        )
        .bearer_auth(secret.token)
        .timeout(TRANSFER);
    let data = data.map(|data| STANDARD.decode(data)).transpose().map_err(|e| e.to_string())?;
    if method == "POST" {
        req = req.header("Content-Type", "application/json");
    }
    if let Some(rev) = revision {
        req = if rev == "*" {
            req.header("If-None-Match", "*")
        } else {
            req.header("If-Match", rev)
        };
    }
    let response = send(req, data, IDLE).await?;
    let status = response.status().as_u16();
    let tag = response
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .map(String::from);
    Ok(
        json!({"status":status,"clientVersion":env!("CARGO_PKG_VERSION"),"revision":tag,"data":STANDARD.encode(bounded(response,MAX_FILE).await?)}),
    )
}

fn pairing_key(key: &str) -> bool {
    (16..=200).contains(&key.len()) && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// `notible://pair?u=…&fp=…&c=…#k=…` (design §4.3). The workspace key rides
/// in the fragment, device to device: it is never sent to the server.
fn pair_link(origin: &str, pin: Option<&str>, code: &str, key: Option<&str>) -> String {
    let enc = |s: &str| url::form_urlencoded::byte_serialize(s.as_bytes()).collect::<String>();
    let mut link = format!("notible://pair?u={}", enc(origin));
    if let Some(pin) = pin {
        link += &format!("&fp=sha256:{}", display(pin));
    }
    link += &format!("&c={}", enc(code));
    if let Some(key) = key {
        link += &format!("#k={key}");
    }
    link
}

fn qr(text: &str) -> Result<Value, String> {
    let code = qrcode::QrCode::with_error_correction_level(text.as_bytes(), qrcode::EcLevel::M)
        .map_err(|e| e.to_string())?;
    let cells: String = code
        .to_colors()
        .iter()
        .map(|c| if *c == qrcode::Color::Dark { '1' } else { '0' })
        .collect();
    Ok(json!({"size": code.width(), "cells": cells}))
}

/// The device's own record (`me`), leaving the server on Disconnect
/// (`leave`), and a pairing code for another device (`invite`). With `key`,
/// `invite` also returns the pairing link and its QR modules.
#[tauri::command]
pub async fn sync_device(id: String, op: String, key: Option<String>) -> Result<Value, String> {
    let secret = stored(&id)?;
    // Refresh capabilities with the saved pin and Access policy, without
    // disclosing the vault's bearer token to a public discovery endpoint.
    if op == "info" && key.is_none() {
        let response = client(secret.pin.as_deref(), secret.access.as_ref())?
            .get(format!("{}/v1/info", secret.origin))
            .send().await.map_err(|e| failure(&e))?;
        let status = response.status().as_u16();
        let data = server_info(&bounded(response, 16384).await?);
        return Ok(json!({"status": status, "data": data}));
    }
    let (method, path) = match op.as_str() {
        "me" => (reqwest::Method::GET, "me"),
        "leave" => (reqwest::Method::DELETE, "me"),
        "invite" => (reqwest::Method::POST, "me/pair"),
        _ => return Err("Invalid device operation".into()),
    };
    if key.as_deref().is_some_and(|k| op != "invite" || !pairing_key(k)) {
        return Err("Invalid pairing key".into());
    }
    let mut req = client(secret.pin.as_deref(), secret.access.as_ref())?
        .request(method.clone(), format!("{}/v1/devices/{path}", secret.origin))
        .bearer_auth(&secret.token);
    if method == reqwest::Method::POST {
        req = req.header("Content-Length", "0");
    }
    let response = req.send().await.map_err(|e| failure(&e))?;
    let status = response.status().as_u16();
    let data: Value = serde_json::from_slice(&bounded(response, 16384).await?).unwrap_or(Value::Null);
    let mut result = json!({"status": status, "data": data});
    if op == "invite" && status == 201 {
        let code = data["code"].as_str().unwrap_or("");
        if code.is_empty() || code.len() > 32 || !code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Err("Invalid pairing code".into());
        }
        let link = pair_link(&secret.origin, secret.pin.as_deref(), code, key.as_deref());
        result["qr"] = qr(&link)?;
        result["link"] = json!(link);
    }
    Ok(result)
}

#[tauri::command]
pub async fn sync_unpair(id: String) -> Result<(), String> {
    forget_token(&id)
}

pub(crate) fn forget_token(id: &str) -> Result<(), String> {
    entry(id)?.delete_credential().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    const FILE: usize = 12 * 1024 * 1024;

    /// A server for one request, on this computer. `serve` gets the connection after the request's head.
    fn serve(handle: impl FnOnce(&mut std::net::TcpStream, String) + Send + 'static) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut head = Vec::new();
            let mut byte = [0];
            while !head.ends_with(b"\r\n\r\n") && socket.read_exact(&mut byte).is_ok() {
                head.push(byte[0]);
            }
            handle(&mut socket, String::from_utf8_lossy(&head).to_lowercase());
        });
        url
    }

    fn exchange(url: String, data: Option<Vec<u8>>, idle: Duration) -> (Result<Vec<u8>, String>, Duration) {
        let started = Instant::now();
        let result = tauri::async_runtime::block_on(async move {
            let response = send(reqwest::Client::new().put(url), data, idle).await?;
            read(response, MAX_FILE, idle).await
        });
        (result, started.elapsed())
    }

    #[test]
    fn a_slow_upload_that_moves_arrives_whole() {
        let idle = Duration::from_millis(700);
        let data: Vec<u8> = (0..FILE).map(|i| (i % 251) as u8).collect();
        let expected = format!("{:x}", Sha256::digest(&data));
        let url = serve(|socket, head| {
            assert!(head.contains(&format!("content-length: {FILE}")), "{head}");
            let mut hash = Sha256::new();
            let mut left = FILE;
            let mut buffer = vec![0; 256 * 1024];
            while left > 0 {
                let n = socket.read(&mut buffer).unwrap();
                if n == 0 { return; }
                hash.update(&buffer[..n]);
                left -= n;
                std::thread::sleep(Duration::from_millis(40));
            }
            let body = format!("{:x}", hash.finalize());
            write!(socket, "HTTP/1.1 200 OK\r\ncontent-length: {}\r\n\r\n{body}", body.len()).unwrap();
        });
        let (result, took) = exchange(url, Some(data), idle);
        assert_eq!(result.map(|b| String::from_utf8(b).unwrap()), Ok(expected));
        assert!(took > idle * 2, "too quick to show anything: {took:?}");
    }

    #[test]
    fn a_dead_connection_ends() {
        let idle = Duration::from_millis(500);
        // Takes nothing, takes everything and never answers, stops in the middle of the answer.
        for (case, size) in [("deaf", FILE), ("silent", 10), ("half", 10)] {
            let url = serve(move |socket, _| {
                if case == "half" {
                    let _ = socket.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\nhalf");
                }
                std::thread::sleep(Duration::from_secs(8));
            });
            let (result, took) = exchange(url, Some(vec![7; size]), idle);
            assert!(result.unwrap_err().starts_with("unreachable: nothing moved"), "{case}");
            assert!(took >= idle && took < Duration::from_secs(6), "{case}: {took:?}");
        }
    }

    #[test]
    fn a_slow_download_that_moves_arrives() {
        let idle = Duration::from_millis(500);
        let url = serve(|socket, _| {
            write!(socket, "HTTP/1.1 200 OK\r\ncontent-length: 12\r\n\r\n").unwrap();
            for _ in 0..12 {
                std::thread::sleep(Duration::from_millis(120));
                socket.write_all(b"x").unwrap();
            }
        });
        let (result, took) = exchange(url, None, idle);
        assert_eq!(result, Ok(vec![b'x'; 12]));
        assert!(took > idle * 2, "{took:?}");
    }

    #[test]
    fn restrict_device_requests() {
        for url in [
            "http://localhost",
            "https://a@b",
            "https://host/foo",
            "https://host/?x",
        ] {
            assert!(origin_url(url).is_err());
        }
        assert_eq!(origin_url("https://NAS:444/").unwrap(), "https://nas:444");
        for bad in [
            "../devices/me/rotate",
            "blobs/../pair",
            "blobs/%2e%2e/pair",
            "blobs/\\evil",
            "https://elsewhere",
        ] {
            assert!(!route("GET", bad));
        }
        assert!(route("GET", "changes?since=1&wait=25"));
        assert!(route("PUT", "blobs/media/id.png"));
        assert!(!route("POST", "devices/me/rotate"));
    }

    #[test]
    fn pin_must_match_leaf() {
        let der = CertificateDer::from(&b"leaf"[..]);
        let name = ServerName::try_from("nas.test").unwrap();
        let verify = |hash| Leaf(hash).verify_server_cert(&der, &[], &name, &[], UnixTime::now());
        let hash = format!("{:x}", Sha256::digest(b"leaf"));
        assert!(client(Some(&hash), None).is_ok());
        assert!(client(Some("bad"), None).is_err());
        assert_eq!(pin_hex(&format!("sha256:{}", display(&hash))).unwrap(), hash);
        assert!(verify(hash).is_ok());
        assert!(verify("0".repeat(64)).is_err());
    }

    #[test]
    fn pairing_link_keeps_the_key_out_of_the_query() {
        let pin = "ab".repeat(32);
        let link = pair_link("https://nas.local:7443", Some(&pin), "K7QX-2M9D", Some("4N8P-Q2ZT-AAAA-BBBB"));
        assert_eq!(
            link,
            format!("notible://pair?u=https%3A%2F%2Fnas.local%3A7443&fp=sha256:{}&c=K7QX-2M9D#k=4N8P-Q2ZT-AAAA-BBBB", display(&pin))
        );
        let (query, fragment) = link.split_once('#').unwrap();
        assert!(!query.contains("4N8P") && fragment == "k=4N8P-Q2ZT-AAAA-BBBB");
        assert!(pair_link("https://x", None, "C", None).ends_with("&c=C"));
        assert!(!pairing_key("short") && !pairing_key("a b c d e f g h i j") && pairing_key("ABCD-EFGH-JKMN-PQRS"));
        let modules = qr(&link).unwrap();
        let size = modules["size"].as_u64().unwrap() as usize;
        assert_eq!(modules["cells"].as_str().unwrap().len(), size * size);
    }

    #[test]
    fn access_tokens_are_header_safe() {
        let ok = Access { id: "abc.access".into(), secret: "s3cr3t".into() };
        assert!(client(None, Some(&ok)).is_ok());
        for bad in ["", "two words", "line\nbreak"] {
            let access = Access { id: "id".into(), secret: bad.into() };
            assert!(client(None, Some(&access)).is_err());
        }
        assert_eq!(display("abcd"), "AB:CD");
    }

    #[test]
    fn info_is_reduced_to_known_fields() {
        let info = server_info(br#"{"name":"Home\u0007","version":"0.1.0","protocol":{"min":1,"max":1},"onboarded":true,"extra":"x"}"#);
        assert_eq!(info, json!({"name":"Home","version":"0.1.0","clientVersion":env!("CARGO_PKG_VERSION"),"features":[],"protocol":{"min":1,"max":1},"onboarded":true}));
        let current = server_info(br#"{"version":"1.0.0","features":["device-invite",5,"bad name","future-2"]}"#);
        assert_eq!(current["features"], json!(["device-invite", "future-2"]));
        assert_eq!(server_info(b"<html>"), Value::Null);
    }
}
