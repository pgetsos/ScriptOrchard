# Code signing policy

Script Orchard publishes official builds on [GitHub Releases](https://github.com/pgetsos/ScriptOrchard/releases). Check the version and filename before installing a download. Report an unexpected publisher, missing signature or checksum mismatch using [our reporting instructions](SECURITY.md#report-privately).

## Windows

The Windows builds through Desktop Bridge v0.12.0 and standalone Desktop 1.0 RC2 are unsigned. We submitted our application for Authenticode signing to the [SignPath Foundation](https://signpath.org/) on 20 December 2026. We are awaiting review and have no approval or certificate from the Foundation yet.

The following credit applies **only to future releases explicitly identified as signed through the Foundation**.

> Free code signing provided by [SignPath.io](https://signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

For those releases, check the **Digital Signatures** tab in the executable’s Properties. Look for a valid signature from **SignPath Foundation**. A file hash alone does not establish a Windows publisher’s identity.

## Updates inside the app

Desktop and the Desktop Bridge can require a signature on the updates they install themselves. This is separate from Windows and RPM signing. A build that contains the project’s public update key accepts only releases whose list of files carries a matching Ed25519 signature. Builds without the key say that update signatures are off. All releases through Desktop Bridge v0.12.0 and Desktop 1.0 RC2 have no key.

## Where a file was built

Releases after v0.12.0 record how GitHub Actions built each file. With GitHub CLI, run `gh attestation verify filename --repo pgetsos/ScriptOrchard`. A software bill of materials ends in `-sbom.cdx.json`.

## Responsibilities and approval

[**@pgetsos**](https://github.com/pgetsos) is the sole maintainer and holds all three roles.

| Role | Responsibility |
| --- | --- |
| Committer | Maintains the application, dependencies, packaging scripts and release workflows. |
| Reviewer | Reviews outside contributions before merging, including changes to dependencies and build automation. |
| Signing approver | Checks the source revision, build origin, test results and requested binaries. Manually approves each SignPath signing request or rejects it if any check fails. |

These roles are held by one person. They do not provide independent review of the maintainer’s own changes. Anyone with release responsibilities must use multi-factor authentication on GitHub and SignPath.

The [release workflow](.github/workflows/release.yml) accepts only a tag on `master` whose commit passed CI. It builds from that source, tests and signs every file, and publishes them together at the end. Only Script Orchard binaries built from the project’s reviewed source may be submitted for SignPath signing. Upstream components such as the Node.js runtime retain their own signatures, if any. We will require the product name and version to match the release before approving a request.

## Linux and other downloads

The project signs RPMs with OpenPGP, starting with Desktop Bridge v0.10.0 revision 3 and standalone Desktop 1.0 RC1. The [RPM instructions](packaging/BRIDGE.md#opensuse-and-rhel-x86-64) cover fingerprint verification, installation and removal. The RPM signing key does not identify a Windows publisher.

Use the matching checksum in `SHA256SUMS` or the file’s separate `.sha256` download. For example, run `Get-FileHash -Algorithm SHA256 .\filename.exe` on Windows or `sha256sum filename` on Linux. Compare the entire result with the published value. Do not run a file that fails verification.

See the [Privacy policy](PRIVACY.md) for what the software stores and which services it contacts.
