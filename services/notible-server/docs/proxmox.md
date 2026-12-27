# Running the server on Proxmox VE

The recommended setup is a **small Debian VM running Docker**, with the server's data on its own virtual disk, the server's own backups going to a second place, and Proxmox Backup Server (PBS) backing up the whole VM.

Docker inside an LXC container is not recommended: Proxmox discourages it, it needs `nesting=1` (often `keyctl=1`), and overlayfs and AppArmor problems tend to appear after host upgrades. A VM gives the server its own kernel and the supported Docker setup. A native LXC installer without Docker may come later.

## 1. Create the VM

In the Proxmox web UI, **Create VM**:

| Tab | Setting |
|---|---|
| General | Name `notible`. Tick *Start at boot*. |
| OS | Debian 13 ("trixie") netinst ISO. |
| System | Machine `q35`, BIOS `OVMF (UEFI)` with an EFI disk, *Qemu Agent* ticked. |
| Disks | `scsi0`: 16 GB system disk, *Discard* and *SSD emulation* ticked on SSD storage. Add `scsi1`: the **data disk**, sized for your notes and media (32 GB is plenty for most; it can grow later). Keep *Backup* ticked on both. |
| CPU | 1 socket, **1 core**, type `host`. |
| Memory | **2048 MB**. Ballooning may stay on with a minimum of 1024 MB. |
| Network | `vmbr0`, VirtIO. |

The server itself uses well under 200 MB of RAM. The rest is for Debian, Docker and the page cache. Increase to 2 cores only if you see sustained CPU use with many devices.

Install Debian with only *SSH server* and *standard system utilities*. Then in the VM:

```sh
sudo apt update && sudo apt install -y qemu-guest-agent
sudo systemctl enable --now qemu-guest-agent
```

Give the VM a fixed address: a DHCP reservation on your router is easiest.

## 2. Mount the data disk

```sh
lsblk                                   # the empty disk, usually /dev/sdb
sudo mkfs.ext4 -L notible-data /dev/sdb
sudo mkdir -p /srv/notible
echo 'LABEL=notible-data /srv/notible ext4 defaults,noatime 0 2' | sudo tee -a /etc/fstab
sudo mount -a
sudo mkdir -p /srv/notible/data
sudo chown 10001:10001 /srv/notible/data && sudo chmod 700 /srv/notible/data
```

The database lives here. It must be a local disk, never an SMB or NFS share.

## 3. Choose where the server's own backups go

The server's scheduled backups should not sit on the same disk as its data. Choose one:

- **A third virtual disk** on different Proxmox storage (another pool or physical disk). Mount it as in step 2 at `/srv/notible-backups`.
- **A NAS share** over NFS or SMB, mounted in the VM, for example NFS:

  ```sh
  sudo apt install -y nfs-common
  sudo mkdir -p /mnt/nas-notible
  echo 'nas.lan:/volume1/notible /mnt/nas-notible nfs4 defaults,_netdev,nofail 0 0' | sudo tee -a /etc/fstab
  sudo mount -a
  ```

Make the folder writable by uid 10001 (`sudo chown 10001:10001 <folder>`). On a NAS, map that uid or allow it in the share's permissions.

## 4. Install Docker

Follow Docker's own instructions for Debian (the `docker-ce` packages from Docker's repository, with the compose plugin). Then turn off the userland proxy so the server sees real client addresses (see [Docker, client addresses](docker.md#client-addresses-and-dockers-userland-proxy)):

```sh
echo '{ "userland-proxy": false }' | sudo tee /etc/docker/daemon.json
sudo systemctl restart docker
```

## 5. Start the server

```sh
sudo mkdir -p /opt/notible && cd /opt/notible
sudo curl -LO https://raw.githubusercontent.com/prejas3/notible-server/main/deploy/compose.yaml
sudo curl -L -o .env https://raw.githubusercontent.com/prejas3/notible-server/main/deploy/.env.example
```

Edit `.env`: `HOST_IP` (the VM's address), `NOTIBLE_DOMAIN`, and `BACKUP_PATH` (from step 3). To keep the data on the data disk instead of a Docker-managed volume, change the data line in `compose.yaml`:

```yaml
    volumes:
      - /srv/notible/data:/data
      - ${BACKUP_PATH:?set BACKUP_PATH in .env}:/backups
```

and remove the `volumes: notible-data:` block at the end. Then follow [Docker quick start](docker.md#quick-start-on-a-lan) from `docker compose up -d`.

For discovery by name in Notible, use `compose.host-network.yaml` instead; it works in a VM because the VM has its own LAN address.

## 6. Proxmox Backup Server

Add a PBS datastore to Proxmox (Datacenter → Storage → Add → Proxmox Backup Server) and a backup job (Datacenter → Backup) for the VM:

- Mode **Snapshot**. With the guest agent the VM's filesystems are frozen for a consistent snapshot. Dirty bitmaps make later backups incremental and quick.
- Schedule daily, at a different time from the server's own backups (03:30 by default).
- Retention, e.g. keep-daily 7, keep-weekly 4, keep-monthly 6.

To make the database consistent at the SQLite level as well, run the server's WAL checkpoint just before the snapshot with a guest-agent fsfreeze hook in the VM:

```sh
sudo mkdir -p /etc/qemu/fsfreeze-hook.d
sudo tee /etc/qemu/fsfreeze-hook.d/10-notible >/dev/null <<'EOF'
#!/bin/sh
[ "$1" = freeze ] && cd /opt/notible && docker compose exec -T notible-server notible-server backup prepare
exit 0
EOF
sudo chmod 755 /etc/qemu/fsfreeze-hook.d/10-notible
```

The `qemu-guest-agent` package installs `/etc/qemu/fsfreeze-hook`, which runs the scripts in `fsfreeze-hook.d`, but the agent calls it only when started with `--fsfreeze-hook`. Check with `systemctl cat qemu-guest-agent`. If the option is missing, add it:

```sh
sudo systemctl edit qemu-guest-agent
# [Service]
# ExecStart=
# ExecStart=/usr/sbin/qemu-ga --fsfreeze-hook
sudo systemctl restart qemu-guest-agent
```

After the next PBS backup, `docker compose logs notible-server` or the audit log shows the checkpoint.

You now have two independent layers: PBS restores the whole VM, the server's own backups restore just the notes database and blobs (see [backups](backups.md)). Test a restore of each once.

**Neither contains the encryption key.** Notes are encrypted on your devices. Keep the key on at least one device and on the recovery sheet. A server backup without it cannot be read by anyone, including you.

## 7. Upgrades

Inside the VM, follow [Docker, upgrade and roll back](docker.md#upgrade-and-roll-back). Taking a manual PBS backup of the VM right before a server upgrade gives a third way back. Keep Debian updated with `apt upgrade`, and Proxmox itself as usual.

## 8. Recovery drill

Use a disposable deployment with synthetic data and separate storage. Keep the original VM running. Record the server version, a file digest and the backup time. Keep credentials and recovery material out of the report.

| Exercise | Evidence to collect |
| --- | --- |
| Upgrade with the existing data volume | Check the new version via `/v1/info`. Read the original bytes with the existing device and compare the digest. |
| Stop during a partial upload | Record the exit code. After restart the last committed version must still read back intact. Retry the write with the original revision and verify the new bytes. |
| Revoke the test device | Repeat a previously successful authenticated read. Expect HTTP 401. |
| Rotate the self-signed certificate | A client trusting only the previous leaf must reject the connection. Verify the replacement fingerprint through the console before trusting it and reading the data again. |
| Application backup | Verify the backup, restore it offline into isolated storage and read the fixture with a freshly paired device. |
| Whole VM backup | Restore to an unused VM ID with all network adapters disconnected. Check that the restored disks are independent before booting. From its console verify the server, backup timestamp and expected fixture. Keep the duplicate off the live network. |

On a disconnected restore, Docker can leave the container exited until the guest has the configured `HOST_IP`. Assign that address with the adapter still disconnected, then start the container again.

Record the two restores separately. An application restore does not exercise the hypervisor archive, guest boot or disk selection.
