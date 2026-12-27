'use strict';

module.exports = process.platform === 'linux' ? require('./linuxDesktop') : require('./win32');
