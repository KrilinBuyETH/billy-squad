// Pont sécurisé entre l'interface et le processus principal (contrat : voir README.md)
const { contextBridge, ipcRenderer } = require("electron");
if (process.platform === "darwin") {
  window.addEventListener("DOMContentLoaded", () => document.body.classList.add("mac"), { once: true });
}

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (cb) => {
  const fn = (_e, ...args) => cb(...args);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
};

contextBridge.exposeInMainWorld("squad", {
  project: { current: call("project:current"), choose: call("project:choose") },
  roles: call("roles:list"),
  links: { list: call("links:list"), add: call("links:add"), update: call("links:update"), remove: call("links:remove") },
  brain: { scan: call("brain:scan"), read: call("brain:read"), open: call("brain:open") },
  engines: call("engines:list"),
  tools: { check: call("tools:check"), install: call("tools:install"), openNode: call("tools:openNode") },
  agents: { open: call("agents:open"), restart: call("agents:restart"), pause: call("agents:pause"), resume: call("agents:resume"), stop: call("agents:stop"), list: call("agents:list"), onChange: on("agents:changed"), onFocus: on("agents:focus"),
    modelChoices: call("agents:modelChoices"), modelInfo: call("agents:modelInfo"), setModel: call("agents:setModel"), onModelFailed: on("agents:modelFailed"), onModelRefused: on("agents:modelRefused") },
  accounts: {
    list: call("accounts:list"), add: call("accounts:add"), remove: call("accounts:remove"), rename: call("accounts:rename"), login: call("accounts:login"),
    codexQuotas: call("accounts:codexQuotas"),
    claudeQuotas: call("accounts:claudeQuotas"),
    setProject: call("accounts:setProject"), project: call("accounts:project"), setAgent: call("accounts:setAgent"), onChange: on("accounts:changed"),
  },
  team: {
    status: call("team:status"), onStatus: on("team:changed"), reply: call("team:reply"),
    list: call("team:list"), readIssue: call("team:readIssue"), save: call("team:save"), rename: call("team:rename"), remove: call("team:remove"), plan: call("team:plan"), launch: call("team:launch"),
  },
  search: { start: call("search:start"), cancel: call("search:cancel"), read: call("search:read"), close: call("search:close"), onUpdate: on("search:update") },
  relay: { list: call("relay:list"), start: call("relay:start"), full: call("relay:full"), cancel: call("relay:cancel"), dismiss: call("relay:dismiss"), onChange: on("relay:changed") },
  projects: {
    list: call("projects:list"), rename: call("projects:rename"), create: call("projects:create"), createNoFolder: call("projects:createNoFolder"), resume: call("projects:resume"),
    pause: call("projects:pause"), stop: call("projects:stop"), forget: call("projects:forget"), archive: call("projects:archive"), restore: call("projects:restore"), hide: call("projects:hide"), archiveMember: call("projects:archiveMember"), onChange: on("projects:changed"),
  },
  term: {
    onData: on("term:data"),
    onExit: on("term:exit"),
    write: (id, data) => ipcRenderer.send("term:write", id, data),
    resize: (id, cols, rows) => ipcRenderer.send("term:resize", id, cols, rows),
    kill: (id) => ipcRenderer.send("term:kill", id),
    resolveLinks: call("term:resolveLinks"),
    openLink: call("term:openLink"),
  },
  messages: { onMessage: on("messages:new") },
  settings: { get: call("settings:get"), set: call("settings:set"), onChange: on("settings:changed") },
  accessibility: { get: call("accessibility:get"), onChange: on("accessibility:changed") },
  updater: { check: call("updater:check"), status: call("updater:status"), onStatus: on("updater:changed") },
  data: { notices: call("data:notices"), onNotice: on("data:notice") },
  i18n: { load: call("i18n:load") },
  usage: { get: call("usage:get"), getLimit: call("usage:getLimit"), setLimit: call("usage:setLimit") },
  models: { list: call("models:list"), set: call("models:set"), choices: call("models:choices") },
  efforts: { list: call("efforts:list"), choices: call("efforts:choices"), set: call("efforts:set") },
  about: { info: call("about:info"), openRepo: call("about:openRepo") },
  codexRights: { list: call("codexRights:list"), set: call("codexRights:set") },
  roleEditor: { save: call("roleEditor:save"), remove: call("roleEditor:remove"), tools: call("roleEditor:tools") },
  catalog: {
    list: call("catalog:list"), addMcp: call("catalog:addMcp"), approveMcp: call("catalog:approveMcp"),
    addSkillSource: call("catalog:addSkillSource"), toggle: call("catalog:toggle"), presets: call("catalog:presets"), remove: call("catalog:remove"), budget: call("catalog:budget"),
  },
  connectors: { list: call("connectors:list"), toggle: call("connectors:toggle"), restore: call("connectors:restore"), removed: call("connectors:removed") },
  assets: {
    info: call("assets:info"), rescan: call("assets:rescan"), search: call("assets:search"), import: call("assets:import"),
    chooseDir: call("assets:chooseDir"), link: call("assets:link"), unlink: call("assets:unlink"),
    open: call("assets:open"), reveal: call("assets:reveal"), fileUrl: call("assets:fileUrl"), copy: call("assets:copy"),
  },
  services: {
    list: call("services:list"), save: call("services:save"), toggle: call("services:toggle"),
    remove: call("services:remove"), test: call("services:test"), untrust: call("services:untrust"),
  },
  online: { search: call("online:search"), add: call("online:add") },
  skills: {
    sources: call("skills:sources"), list: call("skills:list"), download: call("skills:download"),
    read: call("skills:read"), approve: call("skills:approve"),
    active: call("skills:active"), setActive: call("skills:setActive"),
  },
});
