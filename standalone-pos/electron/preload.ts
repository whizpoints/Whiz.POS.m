import { contextBridge, ipcRenderer } from 'electron';

const apiBaseUrl = process.env.WHIZPOS_LOCAL_API || '';

contextBridge.exposeInMainWorld('whiz', {
  isElectron: true,
  apiBaseUrl,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  openExternal: (url: string) => ipcRenderer.invoke('app:open-external', url),
  showDataFolder: () => ipcRenderer.invoke('app:show-data-folder'),
  printHtml: (payload: {
    html: string;
    silent?: boolean;
    printerName?: string;
    pageSize?: { width: number; height: number };
    landscape?: boolean;
  }) => ipcRenderer.invoke('print:html', payload),
  printPdf: (payload: {
    html: string;
    fileName?: string;
    pageSize?: { width: number; height: number };
  }) => ipcRenderer.invoke('print:pdf', payload),
  listPrinters: () => ipcRenderer.invoke('print:list'),
  testPrint: (printerName?: string) => ipcRenderer.invoke('print:test', printerName),
});
