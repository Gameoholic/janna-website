// The only thing the shell knows: where her server is. Everything the
// extension actually does is fetched from there (see background.js), so a
// normal server deploy updates it — no reinstall on her PC.
// Changing this line (or manifest.json) is a SHELL change: that one needs
// the folder replaced and the extension reloaded (see README).
var JANNA_SERVER = 'https://app.jannawebsite.online';
var JANNA_SHELL_VERSION = '1.0.0';
