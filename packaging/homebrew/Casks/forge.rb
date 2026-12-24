cask "forge" do
  arch arm: "arm64", intel: "x64"

  version "0.4.4"
  sha256 arm:   "a670465daa736a197eac25d2e4c93be9293ff6cf265422994939ae48869b0ed9",
         intel: "d551376f40d1f966812f19f6b7e013229762416370e08cef2fb271472bc50c7a"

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
    macOS may block early Forge builds. Use the official release and keep system
    protections and workplace controls in place. If launch is blocked, report
    your macOS version, Mac architecture and the point where it stopped at:
    https://github.com/Membrsltd/forge/discussions/11
    Please do not share credentials or private logs.
  EOS
end
