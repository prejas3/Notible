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
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use uuid::Uuid;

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

fn client(pin: Option<&str>) -> Result<reqwest::Client, String> {
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert(
        "x-notible-protocol",
        reqwest::header::HeaderValue::from_static("1"),
    );
    let mut builder = reqwest::Client::builder()
        .user_agent(concat!("Notible/", env!("CARGO_PKG_VERSION")))
        .default_headers(headers)
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(90));
    if let Some(pin) = pin {
        let hex = pin.replace(':', "").to_ascii_lowercase();
        if hex.len() != 64 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Expected SHA-256 certificate fingerprint".into());
        }
        let config = rustls::ClientConfig::builder_with_provider(default_provider().into())
            .with_safe_default_protocol_versions()
            .map_err(|e| e.to_string())?
            .dangerous()
            .with_custom_certificate_verifier(std::sync::Arc::new(Leaf(hex)))
            .with_no_client_auth();
        builder = builder.use_preconfigured_tls(config);
    }
    builder.build().map_err(|e| e.to_string())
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
}

fn entry(id: &str) -> Result<keyring::Entry, String> {
    let id = Uuid::parse_str(id).map_err(|e| e.to_string())?;
    keyring::Entry::new(
        &crate::sandbox::keyring_service("com.notible.sync.server"),
        &id.to_string(),
    )
    .map_err(|e| e.to_string())
}

async fn bounded(mut response: reqwest::Response, limit: usize) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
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
) -> Result<Value, String> {
    let origin = origin_url(&origin)?;
    let http = client(pin.as_deref())?;
    let approved = crate::sandbox::dialog_answer("Notible Sync").unwrap_or_else(|| {
        app.dialog()
            .message(format!(
                "Notible Sync\n{origin}\n{}",
                pin.as_deref().unwrap_or("HTTPS")
            ))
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
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("Pairing failed ({})", response.status()));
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
    let secret: Credential =
        serde_json::from_str(&entry(&id)?.get_password().map_err(|e| e.to_string())?)
            .map_err(|_| "Invalid sync credential")?;
    let mut req = client(secret.pin.as_deref())?
        .request(
            method.parse().map_err(|_| "Invalid method")?,
            format!("{}/v1/vaults/{}/{}", secret.origin, secret.vault, path),
        )
        .bearer_auth(secret.token);
    if let Some(data) = data {
        req = req.body(STANDARD.decode(data).map_err(|e| e.to_string())?);
    }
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
    let response = req.send().await.map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    let tag = response
        .headers()
        .get("etag")
        .and_then(|v| v.to_str().ok())
        .map(String::from);
    Ok(
        json!({"status":status,"revision":tag,"data":STANDARD.encode(bounded(response,64*1024*1024).await?)}),
    )
}

#[tauri::command]
pub async fn sync_unpair(id: String) -> Result<(), String> {
    entry(&id)?.delete_credential().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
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
        assert!(client(Some(&hash)).is_ok());
        assert!(client(Some("bad")).is_err());
        assert!(verify(hash).is_ok());
        assert!(verify("0".repeat(64)).is_err());
    }
}
