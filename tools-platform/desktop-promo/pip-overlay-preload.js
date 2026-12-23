'use strict';
// 画中画镜像的最小桥：只把鼠标位置交给主进程，由宿主网页决定是拖动还是点击。
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('DragonPipBridge', { pointer: event => ipcRenderer.send('dragon-pip:pointer', event) });
