// bus.js — single shared event emitter connecting bot/tiktok logic to the UI + overlays.
// Events: 'feed' (live activity), 'winner' (gambling win), 'link', 'status', 'points'
const { EventEmitter } = require('events')
const bus = new EventEmitter()
bus.setMaxListeners(50)
module.exports = bus
