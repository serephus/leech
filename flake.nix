{
  description = "leech: LeetCode sync GitHub Action — CLI package and development shell";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    utils.url = "github:numtide/flake-utils";
    nixit = {
      url = "github:serephus/nixit";
      inputs.nixpkgs.follows = "nixpkgs";
      inputs.flake-utils.follows = "utils";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      utils,
      nixit,
      ...
    }:
    {
      githubRepositories.leech = nixit.lib.githubRepository {
        owner = "serephus";
        name = "leech";

        description = "Cookie-authenticated LeetCode sync GitHub Action with templated output.";
        homepage = "https://leech.sereph.us";
        topics = [
          "github-action"
          "leetcode"
          "nix"
          "typescript"
        ];
        visibility = "public";

        features = {
          wiki.enable = false;
          issues.enable = true;
          projects.enable = false;
          discussions.enable = false;
        };

        is_template = false;
        is_archived = false;

        pull = {
          merge.enable = true;
          squash.enable = false;
          rebase.enable = false;
          auto_merge = true;
          delete_branch_on_merge = true;
          update_branch = true;
        };

        actions = {
          enable = true;
          policy = "all";
          default_token_permissions = "write";
          allow_pr_approval = true;
        };

        rulesets = {
          default = {
            enforcement = "active";
            conditions.ref_name.include = [ "~DEFAULT_BRANCH" ];
            rules = [
              { type = "deletion"; }
              { type = "non_fast_forward"; }
            ];
          };
          pr = {
            enforcement = "active";
            bypass_actors = [
              {
                actor_id = 10562;
                actor_type = "integration";
                bypass_mode = "exempt";
              }
            ];
            conditions.ref_name.include = [ "~DEFAULT_BRANCH" ];
            rules = [
              {
                type = "required_status_checks";
                parameters = {
                  strict_required_status_checks_policy = true;
                  required_status_checks = [
                    { "context" = "check"; }
                    { "context" = "site"; }
                    { "context" = "Mergify Merge Protections"; integration_id = 10562; }
                  ];
                };
              }
            ];
          };
        };
      };
    }
    // utils.lib.eachDefaultSystem (
      system:
      let
        pkgs = import nixpkgs { inherit system; };
        version = (builtins.fromJSON (builtins.readFile ./package.json)).version;
        src = self;
      in
      {
        packages.default = pkgs.stdenv.mkDerivation {
          pname = "leech";
          inherit version src;

          nativeBuildInputs = [
            pkgs.makeWrapper
            pkgs.nodejs_24
            pkgs.pnpm
            pkgs.pnpmConfigHook
          ];

          pnpmDeps = pkgs.fetchPnpmDeps {
            pname = "leech";
            inherit version src;
            fetcherVersion = 4;
            hash = "sha256-V/qWt6Nwy1nGJiRFWaFnHlh06FTqHlqsvNqttPdDioE=";
          };

          buildPhase = ''
            runHook preBuild
            pnpm build
            runHook postBuild
          '';

          installPhase = ''
            runHook preInstall
            mkdir -p $out/lib/node_modules/leech $out/bin
            cp -r dist $out/lib/node_modules/leech/
            makeWrapper ${pkgs.nodejs_24}/bin/node $out/bin/leech \
              --add-flags $out/lib/node_modules/leech/dist/cli.js
            runHook postInstall
          '';

          meta = {
            description = "Sync LeetCode submissions to a git repository (CLI)";
            license = {
              fullName = "GLWT (Good Luck With That) Public License";
              shortName = "GLWTPL";
              url = "https://github.com/me-shaon/GLWTPL";
            };
            mainProgram = "leech";
          };
        };

        apps.default = {
          type = "app";
          program = "${self.packages.${system}.default}/bin/leech";
        };

        devShells.default = pkgs.mkShell {
          name = "leech";
          packages = with pkgs; [
            nodejs_24
            pnpm
          ];
          shellHook = ''
            echo "leech dev shell: node $(node --version) / pnpm $(pnpm --version)"
          '';
        };
      }
    );
}
