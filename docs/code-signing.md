# Code signing

## Code signing policy

Windows builds of SpotLootWin are meant to be signed through the SignPath Foundation's free programme for
open-source projects. Once the project is accepted, this line applies:

> Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

- **What is signed:** only `SpotLootWin.exe` and the `SpotLootWin-Setup-<version>.exe` installer, built by the
  [Windows app workflow](../.github/workflows/release.yml) on GitHub's own machines from a version tag of this
  repository. Nothing built on a personal computer is signed.
- **Who does what:** committers and reviewers are the members of the [SpotLootWin organization](https://github.com/SpotLootWin);
  every release signature is approved by an organization owner in SignPath. Everyone with a role uses two-factor
  sign-in on GitHub and SignPath.
- **Privacy:** SpotLootWin sends nothing about you anywhere. It downloads the public free-games lists and checks for
  new versions from this GitHub repository, and opens store pages only when you ask. Details: [PRIVACY.md](../PRIVACY.md).
- **Uninstalling:** Windows Settings → Apps → SpotLootWin → Uninstall.

## Why Windows shows "Windows protected your PC"

Microsoft Defender SmartScreen shows that notice for downloads that are not signed, or that are signed but still new.
Signing replaces "Unknown publisher" with a real publisher name, and the notice stops once enough people have
downloaded and run signed versions. No code change can remove it; only signing and time can.

| Route | Cost | Fits SpotLootWin? |
|---|---|---|
| **SignPath Foundation** (chosen) | Free for open-source projects | Yes: GPL-3.0, built in CI. Publisher shows as "SignPath Foundation". |
| Azure Artifact Signing (was Trusted Signing) | about $10 a month | Individuals only in the USA and Canada; organizations in the USA, Canada, EU and UK. |
| OV certificate (Sectigo, DigiCert, Certum…) | about $150 to $300 a year, plus a hardware key or cloud HSM | Works anywhere; same slow SmartScreen start. |
| EV certificate | $400+ a year | No longer skips SmartScreen (Microsoft changed this in 2024). |
| Microsoft Store (MSIX) | Free | Store installs never show SmartScreen: Microsoft signs the package. Worth adding later. |

## Turning signing on (maintainers)

The workflow already has the signing steps. They stay off until these settings exist, and then run on every `v*` tag.

1. Publish an unsigned preview release first (SignPath only accepts projects that are already released).
2. Apply at <https://signpath.org/apply> with this repository. Turn on two-factor sign-in on GitHub for everyone with a role.
3. Once accepted, in SignPath:
   - Install the SignPath GitHub App on this repository and add GitHub as a trusted build system for the project.
   - Create the project `spotlootwin` with a signing policy `release-signing` (manual approval).
   - Add two artifact configurations, with these slugs and contents:

     `app`
     ```xml
     <?xml version="1.0" encoding="utf-8"?>
     <artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
       <zip-file>
         <pe-file path="SpotLootWin.exe" product-name="SpotLootWin">
           <authenticode-sign/>
         </pe-file>
       </zip-file>
     </artifact-configuration>
     ```

     `installer`
     ```xml
     <?xml version="1.0" encoding="utf-8"?>
     <artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
       <zip-file>
         <pe-file path="SpotLootWin-Setup-*.exe" product-name="SpotLootWin">
           <authenticode-sign/>
         </pe-file>
       </zip-file>
     </artifact-configuration>
     ```
   - Create a CI user with submitter rights and copy its API token.
4. In this repository's Settings → Secrets and variables → Actions:
   - Secret `SIGNPATH_API_TOKEN`: the CI user's token.
   - Variable `SIGNPATH_ORGANIZATION_ID`: the SignPath organization id.
   - Optional variables `SIGNPATH_PROJECT_SLUG` and `SIGNPATH_POLICY_SLUG` if you chose other names.
5. Push a tag such as `v0.2.0`. The run waits (up to an hour per step) for two approvals in SignPath: the app, then the
   installer built around it. The release job checks both signatures before publishing.

Signed releases skip the small "differential update" files, so installed copies download each update in full.
