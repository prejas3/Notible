# Google and Outlook calendar OAuth

Notible uses the native Authorization Code flow with PKCE. Signing in opens
the system browser, and the response comes back to a random `127.0.0.1` port.

## Release configuration

Set the public client identifiers before building:

```powershell
$env:NOTIBLE_GOOGLE_CLIENT_ID="desktop-app-client-id.apps.googleusercontent.com"
$env:NOTIBLE_MICROSOFT_CLIENT_ID="entra-application-id"
npm run tauri -- build
```

The identifiers can also be environment variables of the process that starts
the built app. They are not secrets, but do not commit identifiers that
belong to a private test environment.

## Google Cloud

1. Enable the Google Calendar API.
2. Configure the OAuth consent screen.
3. Create an OAuth client of type **Desktop app**.
4. Notible's only scope is `calendar.readonly`.

## Microsoft Entra

1. Register the application as a public desktop client.
2. Add a loopback redirect for the system browser.
3. Allow the account types the registration is meant for.
4. Add the delegated Microsoft Graph permission `Calendars.Read`.
5. Notible also asks for `offline_access` to refresh the session.

## Security

- `state` and PKCE S256 are generated separately for each sign-in.
- The callback listens only on `127.0.0.1` and expires after 180 seconds.
- Tokens are kept in Windows Credential Manager through the system keyring.
- The workspace stores only calendar names and identifiers and a local cache
  of events. It stores no tokens and no client secrets.
- The integration only reads. It does not create or change events and does
  not raise Notible notifications.
