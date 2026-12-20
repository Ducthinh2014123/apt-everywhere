{
  description = "Use apt commands across Linux, macOS, Windows, and Termux package managers";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs: {
        default = pkgs.rustPlatform.buildRustPackage {
          pname = "apt-everywhere";
          version = "0.2.0";
          __structuredAttrs = true;

          src = self;
          cargoLock.lockFile = ./Cargo.lock;

          meta = {
            description = "Use apt commands across Linux, macOS, Windows, and Termux package managers";
            homepage = "https://github.com/Ducthinh2014123/apt-everywhere";
            license = pkgs.lib.licenses.mit;
            mainProgram = "apt-everywhere";
          };
        };
      });

      apps = forAllSystems (pkgs: {
        default = {
          type = "app";
          program = "${self.packages.${pkgs.stdenv.hostPlatform.system}.default}/bin/apt-everywhere";
        };
      });
    };
}
