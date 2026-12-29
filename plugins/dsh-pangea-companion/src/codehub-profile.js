// Installed only through Desktop's private workbench IPC. Never merge this
// credential into process.env, Git's environment or an Agent launch profile.
let installed
export function installCodeHubProfile(profile) {
  installed = Object.freeze({
    PANGEA_CODEHUB_API_URL: profile.PANGEA_CODEHUB_API_URL || '',
    PANGEA_CODEHUB_TOKEN: profile.PANGEA_CODEHUB_TOKEN || '',
  })
}
export function codeHubProfile() { return installed ?? process.env }
