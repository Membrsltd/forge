# Package manager files

Copies of what is published elsewhere, kept here so a release can update them.

- `homebrew/Casks/forge.rb` is published in the tap repository
  [Membrsltd/homebrew-forge](https://github.com/Membrsltd/homebrew-forge).
- `winget/manifests/...` is submitted to
  [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs).

For each new release, change the version and the SHA-256 values (from the
release's `SHA256SUMS.txt`), then push the cask to the tap and open a new
winget pull request with a folder named for the new version.
