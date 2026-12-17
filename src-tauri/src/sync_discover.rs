//! NO-383: list Notible servers on this network over mDNS (`_notible._tcp`).
//! A legacy one-shot query from an ephemeral port: responders answer it
//! straight back (RFC 6762 §6.7), so nothing listens on 5353 here. The
//! result is only a suggestion: pairing still needs a code, and an unknown
//! certificate is still shown to the user before anything is sent.
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket};
use std::time::{Duration, Instant};

const SERVICE: &str = "_notible._tcp.local";
const GROUP: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 251);

fn query(id: u16) -> Vec<u8> {
    let mut out = Vec::with_capacity(40);
    out.extend_from_slice(&id.to_be_bytes());
    out.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    for label in SERVICE.split('.') {
        out.push(label.len() as u8);
        out.extend_from_slice(label.as_bytes());
    }
    out.extend_from_slice(&[0, 0, 12, 0, 1]);
    out
}

fn name(buf: &[u8], start: usize) -> Option<(String, usize)> {
    let (mut labels, mut at, mut end, mut jumps) = (Vec::new(), start, None, 0);
    loop {
        let len = *buf.get(at)? as usize;
        if len == 0 {
            return Some((labels.join("."), end.unwrap_or(at + 1)));
        }
        if len & 0xc0 == 0xc0 {
            jumps += 1;
            if jumps > 16 {
                return None;
            }
            end.get_or_insert(at + 2);
            at = ((len & 0x3f) << 8) | *buf.get(at + 1)? as usize;
            continue;
        }
        if len > 63 {
            return None;
        }
        labels.push(String::from_utf8_lossy(buf.get(at + 1..at + 1 + len)?).into_owned());
        at += 1 + len;
    }
}

#[derive(Default)]
struct Found {
    instances: Vec<String>,
    srv: BTreeMap<String, (u16, String)>,
    a: BTreeMap<String, Vec<Ipv4Addr>>,
}

/// Collect the records of one response; anything malformed is dropped.
fn read(buf: &[u8], found: &mut Found) -> Option<()> {
    if buf.len() < 12 || buf[2] & 0x80 == 0 {
        return None;
    }
    let count = |i: usize| u16::from_be_bytes([buf[i], buf[i + 1]]) as usize;
    let (questions, records) = (count(4), count(6) + count(8) + count(10));
    let mut at = 12;
    for _ in 0..questions {
        at = name(buf, at)?.1 + 4;
    }
    for _ in 0..records.min(64) {
        let (owner, next) = name(buf, at)?;
        let head = buf.get(next..next + 10)?;
        let kind = u16::from_be_bytes([head[0], head[1]]);
        let len = u16::from_be_bytes([head[8], head[9]]) as usize;
        let data = next + 10;
        buf.get(data..data + len)?;
        let owner = owner.to_ascii_lowercase();
        match kind {
            12 if owner == SERVICE => {
                let instance = name(buf, data)?.0;
                if !found.instances.contains(&instance) {
                    found.instances.push(instance);
                }
            }
            33 if len >= 7 => {
                let port = u16::from_be_bytes([buf[data + 4], buf[data + 5]]);
                found
                    .srv
                    .insert(owner, (port, name(buf, data + 6)?.0.to_ascii_lowercase()));
            }
            1 if len == 4 => {
                let ip = Ipv4Addr::new(buf[data], buf[data + 1], buf[data + 2], buf[data + 3]);
                let list = found.a.entry(owner).or_default();
                if !list.contains(&ip) {
                    list.push(ip);
                }
            }
            _ => {}
        }
        at = data + len;
    }
    Some(())
}

fn servers(found: &Found) -> Vec<Value> {
    let mut out = Vec::new();
    for instance in &found.instances {
        let Some((port, host)) = found.srv.get(&instance.to_ascii_lowercase()) else {
            continue;
        };
        let label = instance
            .strip_suffix(&format!(".{SERVICE}"))
            .unwrap_or(instance);
        for ip in found.a.get(host).into_iter().flatten() {
            if ip.is_unspecified() || ip.is_multicast() || ip.is_broadcast() || *port == 0 {
                continue;
            }
            out.push(json!({"name": label, "origin": format!("https://{ip}:{port}")}));
        }
    }
    out
}

fn ask(local: Ipv4Addr, port: u16, wait: Duration) -> std::io::Result<Vec<Value>> {
    let raw = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::DGRAM, Some(socket2::Protocol::UDP))?;
    if !local.is_unspecified() {
        raw.set_multicast_if_v4(&local)?;
    }
    raw.bind(&SocketAddrV4::new(local, 0).into())?;
    let socket: UdpSocket = raw.into();
    socket.set_multicast_ttl_v4(255)?;
    socket.set_read_timeout(Some(Duration::from_millis(150)))?;
    let id = (std::process::id() as u16) ^ 0x4e53;
    let packet = query(id);
    let target = SocketAddrV4::new(GROUP, port);
    let mut found = Found::default();
    let start = Instant::now();
    let mut sent = 0;
    let mut buf = [0u8; 9000];
    while start.elapsed() < wait {
        // Twice: a single multicast datagram is easily lost on Wi-Fi.
        if sent < 2 && start.elapsed() >= Duration::from_millis(sent * 400) {
            let _ = socket.send_to(&packet, target);
            sent += 1;
        }
        if let Ok((n, _)) = socket.recv_from(&mut buf) {
            if n >= 2 && u16::from_be_bytes([buf[0], buf[1]]) == id {
                let _ = read(&buf[..n], &mut found);
            }
        }
    }
    Ok(servers(&found))
}

#[tauri::command]
pub async fn sync_discover() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let wait = Duration::from_millis(1500);
        // A test instance asks on loopback only: no firewall prompt for a
        // test build, and a scenario answers there.
        let sandbox = crate::sandbox::is_test_instance();
        let lan = std::thread::spawn(move || {
            if sandbox {
                Vec::new()
            } else {
                ask(Ipv4Addr::UNSPECIFIED, 5353, wait).unwrap_or_default()
            }
        });
        let mut all = ask(Ipv4Addr::LOCALHOST, 5353, wait).unwrap_or_default();
        all.extend(lan.join().unwrap_or_default());
        let mut seen = std::collections::HashSet::new();
        all.retain(|server| seen.insert(server["origin"].to_string()));
        json!(all)
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn reads_the_servers_answer() {
        // Produced by services/notible-server/src/mdns.ts respond() for
        // "Home server" on 192.168.1.20 and 10.0.0.5, port 7443.
        let reply = hex("424284000001000100000004085f6e6f7469626c65045f746370056c6f63616c00000c0001085f6e6f7469626c65045f746370056c6f63616c00000c00010000000a00210b486f6d6520736572766572085f6e6f7469626c65045f746370056c6f63616c000b486f6d6520736572766572085f6e6f7469626c65045f746370056c6f63616c00002180010000000a0019000000001d130b6e6f7469626c652d6e6173056c6f63616c000b486f6d6520736572766572085f6e6f7469626c65045f746370056c6f63616c00001080010000000a000403763d310b6e6f7469626c652d6e6173056c6f63616c00000180010000000a0004c0a801140b6e6f7469626c652d6e6173056c6f63616c00000180010000000a00040a000005");
        let mut found = Found::default();
        read(&reply, &mut found).unwrap();
        assert_eq!(
            servers(&found),
            vec![
                json!({"name":"Home server","origin":"https://192.168.1.20:7443"}),
                json!({"name":"Home server","origin":"https://10.0.0.5:7443"}),
            ]
        );
        // Truncated, looping or query packets give nothing and never panic.
        for cut in 0..reply.len() {
            let _ = read(&reply[..cut], &mut Found::default());
        }
        let mut looped = reply.clone();
        looped.truncate(12);
        looped[5] = 0;
        looped[7] = 1;
        looped.extend_from_slice(&[0xc0, 12]);
        assert!(read(&looped, &mut Found::default()).is_none());
        assert!(read(&query(1), &mut Found::default()).is_none());
        assert_eq!(&query(7)[12..21], b"\x08_notible");
    }
}
