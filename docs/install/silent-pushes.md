# Silent pushes

Without APNs credentials the server sends no pushes. The iOS and Watch apps then catch up when they
open, and from background app refresh, which iOS runs when it chooses. With them, the server sends
a silent push after each change, so the apps sync in the background within seconds.

## 1. Create an APNs key

In your Apple developer account, go to Certificates, Identifiers & Profiles → Keys, and create a
key with Apple Push Notifications service enabled. Download the `.p8` file, and note its key ID and
your team ID.

## 2. Give the server the key

Set all three of `MEM_APNS_KEY`, `MEM_APNS_KEY_ID` and `MEM_APNS_TEAM_ID`, or none. The server
refuses to start with only some of them.

### Docker Compose

Add to the `server` service, with the contents of the `.p8` file indented under `MEM_APNS_KEY: |`:

```yaml
    environment:
      MEM_APNS_KEY: |
        -----BEGIN PRIVATE KEY-----
        MIGTAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBHkwdwIBAQQg...
        -----END PRIVATE KEY-----
      MEM_APNS_KEY_ID: ABC123DEFG
      MEM_APNS_TEAM_ID: TEAM123456
```

### Docker

Add to the server command, with the `.p8` file in the current directory:

```sh
  -e MEM_APNS_KEY="$(cat AuthKey_ABC123DEFG.p8)" \
  -e MEM_APNS_KEY_ID=ABC123DEFG \
  -e MEM_APNS_TEAM_ID=TEAM123456 \
```

To mount the key as a file instead, see [Secrets as files](docker-secrets.md), and use
`MEM_APNS_KEY_FILE`.

## 3. Check it works

Restart the server. Without credentials, it logs `MEM_APNS_KEY is not set` at startup. Check that
line is gone:

```sh
docker compose logs server | grep 'MEM_APNS_KEY is not set'
```

With plain Docker, use `docker logs mem`. It prints nothing once the key is set.

## Your own bundle ID

If you build the iOS app under your own bundle ID, set `MEM_APNS_TOPIC` to it, and give the Watch
app that ID with `.watchkitapp` appended.
