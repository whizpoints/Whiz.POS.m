import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

type PrintPayload = {
  html: string;
  silent?: boolean;
  printerName?: string;
  pageSize?: { width: number; height: number };
  landscape?: boolean;
};

type PrintResult = {
  success: boolean;
  reason?: string;
  code?: string;
  mode?: 'silent' | 'dialog' | 'pdf';
  filePath?: string;
  canceled?: boolean;
};

function tempHtmlPath() {
  const dir = path.join(app.getPath('temp'), 'whizpoint-print');
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `print-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
}

async function loadHtmlWindow(html: string): Promise<{ win: BrowserWindow; file: string }> {
  const file = tempHtmlPath();
  fs.writeFileSync(file, html, 'utf8');
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  await win.loadFile(file);
  // Give layout/fonts a moment to settle before handing to the print driver.
  await new Promise((resolve) => setTimeout(resolve, 350));
  return { win, file };
}

function cleanup(win: BrowserWindow, file: string) {
  setTimeout(() => {
    try {
      win.destroy();
    } catch {}
    try {
      fs.unlinkSync(file);
    } catch {}
  }, 1500);
}

async function printHtml(
  payload: PrintPayload,
  getWindow: () => BrowserWindow | null,
): Promise<PrintResult> {
  const html = payload?.html || '<html><body>Nothing to print</body></html>';
  const silent = payload.silent === true;
  const deviceName = (payload.printerName || '').trim() || undefined;

  // True silent printing only makes sense when a real thermal/default printer
  // is configured. If silent was requested but no matching printer exists,
  // fail fast with a machine-readable code so the renderer can fall back to
  // a one-click PDF instead of hanging on a missing device.
  if (silent) {
    const host = getWindow();
    let printers: Array<{ name?: string }> = [];
    try {
      printers = host ? await host.webContents.getPrintersAsync() : [];
    } catch {
      printers = [];
    }
    if (deviceName && !printers.some((p) => p?.name === deviceName)) {
      return {
        success: false,
        code: 'PRINTER_NOT_FOUND',
        reason: `Printer "${deviceName}" was not found on this computer.`,
      };
    }
    if (!deviceName && printers.length === 0) {
      return {
        success: false,
        code: 'NO_PRINTER',
        reason: 'No printer is installed or connected on this computer.',
      };
    }
  }

  const { win, file } = await loadHtmlWindow(html);
  try {
    const result = await new Promise<{ success: boolean; reason?: string }>((resolve) => {
      win.webContents.print(
        {
          silent,
          deviceName,
          printBackground: true,
          landscape: !!payload.landscape,
          margins: { marginType: 'custom', top: 0, bottom: 0, left: 0, right: 0 },
          pageSize: payload.pageSize || { width: 80000, height: 297000 },
        },
        (success, failureReason) => resolve({ success, reason: failureReason }),
      );
    });
    return { ...result, mode: silent ? 'silent' : 'dialog' };
  } finally {
    cleanup(win, file);
  }
}

async function printToPdf(payload: {
  html: string;
  fileName?: string;
  pageSize?: { width: number; height: number };
}): Promise<PrintResult> {
  const html = payload?.html || '<html><body>Nothing to export</body></html>';
  const { win, file } = await loadHtmlWindow(html);
  try {
    const pdfBuffer = await win.webContents.printToPDF({
      pageSize: payload.pageSize || { width: 80000, height: 297000 },
      printBackground: true,
      margins: { marginType: 'none' },
    });
    const defaultName = payload.fileName || `receipt-${Date.now()}.pdf`;
    const { filePath, canceled } = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('downloads') || os.homedir(), defaultName),
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) {
      return { success: false, canceled: true, mode: 'pdf', reason: 'PDF save cancelled.' };
    }
    fs.writeFileSync(filePath, pdfBuffer);
    return { success: true, mode: 'pdf', filePath };
  } finally {
    cleanup(win, file);
  }
}

export function registerPrinting(getWindow: () => BrowserWindow | null) {
  ipcMain.handle('print:html', async (_event, payload: PrintPayload) => {
    try {
      return await printHtml(payload, getWindow);
    } catch (error) {
      return {
        success: false,
        code: 'PRINT_ERROR',
        reason: error instanceof Error ? error.message : String(error),
      } satisfies PrintResult;
    }
  });

  ipcMain.handle(
    'print:pdf',
    async (
      _event,
      payload: { html: string; fileName?: string; pageSize?: { width: number; height: number } },
    ) => {
      try {
        return await printToPdf(payload);
      } catch (error) {
        return {
          success: false,
          code: 'PDF_ERROR',
          mode: 'pdf',
          reason: error instanceof Error ? error.message : String(error),
        } satisfies PrintResult;
      }
    },
  );

  ipcMain.handle('print:list', async () => {
    try {
      const win = getWindow();
      if (!win) return [];
      return await win.webContents.getPrintersAsync();
    } catch {
      return [];
    }
  });

  ipcMain.handle('print:test', async (_event, printerName?: string) => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      @page { size: 80mm auto; margin: 0; }
      body { font-family: Arial, sans-serif; font-weight: bold; margin: 0; padding: 8mm 5mm; width: 70mm; margin-left: 5mm; }
      h1 { font-size: 18px; margin: 0 0 8px; text-align: center; text-transform: uppercase; }
      p { font-size: 12px; margin: 4px 0; text-align: center; }
      .line { border-top: 1px dashed #000; margin: 10px 0; }
    </style></head><body>
      <h1>WhizPoint POS</h1>
      <p>Printer test page</p>
      <div class="line"></div>
      <p>If you can read this, receipt printing works.</p>
      <p>${new Date().toLocaleString()}</p>
    </body></html>`;
    return printHtml({ html, silent: false, printerName }, getWindow);
  });
}
