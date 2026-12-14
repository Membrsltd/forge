cask "forge" do
  arch arm: "arm64", intel: "x64"

  version "0.3.0"
  sha256 arm:   "16aeba178eacafde310f526b35394e69afd2181ec8fde9eb6b6f6b0a3aa0d6ae",
         intel: "ff3f7abf0b2714690232e5e183db21e981f5040444539bc6e09f07d9b0020f62"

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
