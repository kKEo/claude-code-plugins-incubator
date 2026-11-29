# Signing and notarising macOS binaries in a release workflow

Read this when the project ships macOS binaries. Without a Developer ID signature and notarisation, a downloaded binary is quarantined and Gatekeeper refuses it until the user clears the flag by hand.

## Make it optional

Let the workflow work without the secrets and switch signing on when they exist. Forks and first releases then still build, and the release notes say which trust level the files have:

- no certificate: ad-hoc signature (`codesign --sign -`); notes tell users to run `xattr -dr com.apple.quarantine <folder>`;
- certificate only: Developer ID signature, not notarised; same note;
- certificate and Apple ID: signed and notarised; no note needed.

## Secrets

| Secret | What it is |
|---|---|
| `MACOS_CERTIFICATE` | A Developer ID Application certificate with its private key, exported as `.p12`, then `base64 -i cert.p12` |
| `MACOS_CERTIFICATE_PASSWORD` | The `.p12` password |
| `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD` | An Apple ID, its team, and an app-specific password, for `notarytool` |

Secrets cannot be tested in an `if:` directly; copy them into `env:` at job level and test `env.MACOS_CERTIFICATE != ''`.

## Import the certificate into a temporary keychain

```yaml
- name: Import the signing certificate
  if: env.MACOS_CERTIFICATE != ''
  run: |
    keychain="$RUNNER_TEMP/signing.keychain-db"
    password="$(uuidgen)"
    echo "$MACOS_CERTIFICATE" | base64 --decode > "$RUNNER_TEMP/certificate.p12"
    security create-keychain -p "$password" "$keychain"
    security set-keychain-settings -lut 21600 "$keychain"
    security unlock-keychain -p "$password" "$keychain"
    security import "$RUNNER_TEMP/certificate.p12" -P "$MACOS_CERTIFICATE_PASSWORD" -A -t cert -f pkcs12 -k "$keychain"
    security set-key-partition-list -S apple-tool:,apple: -k "$password" "$keychain" >/dev/null
    security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')
    rm -f "$RUNNER_TEMP/certificate.p12"
    identity="$(security find-identity -v -p codesigning "$keychain" | grep -o '"Developer ID Application: [^"]*"' | head -1 | tr -d '"')"
    [ -n "$identity" ] || { echo "::error::no Developer ID Application identity in MACOS_CERTIFICATE"; exit 1; }
    echo "SIGN_IDENTITY=$identity" >> "$GITHUB_ENV"

- name: Remove the signing keychain
  if: always() && env.MACOS_CERTIFICATE != ''
  run: security delete-keychain "$RUNNER_TEMP/signing.keychain-db" || true
```

`set-key-partition-list` is what lets `codesign` use the key without a prompt that nobody can answer on a runner. The keychain must be added to the search list, or `codesign` does not find the identity.

## Sign

```bash
# SIGN_IDENTITY comes from the import step; without it the signature is ad-hoc ("-").
# $file is each binary in turn and $t its name, for the identifier.
IDENTITY="${SIGN_IDENTITY:--}"
# The hardened runtime and a timestamp are required for notarisation; an ad-hoc signature takes neither.
if [ "$IDENTITY" = "-" ]; then
    codesign --force --sign - --identifier "com.example.$t" "$file"
else
    codesign --force --sign "$IDENTITY" --options runtime --timestamp --identifier "com.example.$t" "$file"
fi
codesign --verify --strict "$file"
```

Sign after `strip`, never before: stripping changes the file and breaks the signature.

## Notarise

```bash
ditto -c -k --keepParent "$STAGE/bin" "dist/bin.zip"
RESULT="$(xcrun notarytool submit dist/bin.zip --wait --output-format json \
    --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD")"
STATUS="$(python3 -c 'import json,sys; print(json.load(sys.stdin).get("status", ""))' <<<"$RESULT")"
[ "$STATUS" = "Accepted" ] || { echo "notarisation failed: $STATUS"; exit 1; }
```

- **`notarytool` can exit 0 for a rejected submission.** Read the `status` field; on anything but `Accepted`, print `xcrun notarytool log <id>` and fail.
- **Bare executables cannot be stapled.** Only app bundles, disk images and packages take a stapled ticket; for command-line tools Gatekeeper looks the ticket up online at first launch. Do not add a `stapler` step for them: it fails.
- Notarisation needs the signature, so require `SIGN_IDENTITY` whenever the Apple ID secrets are set, and say which one is missing.
