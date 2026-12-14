cask "forge" do
  arch arm: "arm64", intel: "x64"

  version "0.3.1"
  sha256 arm:   "ced86cba2aae9d87bfdaefe2cbb6b14e468c5d1e39e529fa771014f46a4e391e",
         intel: "a1b7a4684b2d6d4a42e40f05be9151184bcdb793b4110f7c9059df136b63353e"

  url "https://github.com/Membrsltd/forge/releases/download/v#{version}/Forge-#{version}-mac-#{arch}.dmg"
  name "Forge"
  desc "Tests invention ideas against reality with real scientific tools"
  homepage "https://github.com/Membrsltd/forge"

  livecheck do
    url :url
    strategy :github_latest
  end

  depends_on macos: ">= :big_sur"

  app "Forge.app"

  zap trash: [
    "~/Library/Application Support/Forge",
    "~/Library/Logs/Forge",
    "~/Library/Preferences/com.forge.app.plist",
    "~/Library/Saved Application State/com.forge.app.savedState",
  ]

  caveats <<~EOS
    Forge is not yet signed with an Apple Developer ID, so macOS will say it
    "is damaged and can't be opened" the first time. It is not damaged. Clear
    the quarantine flag once and it opens normally:

      xattr -dr com.apple.quarantine /Applications/Forge.app
  EOS
end
