import { Menu, type MenuItemConstructorOptions } from 'electron';

type MenuActions = {
  onOpenPos: () => void;
  onOpenAdmin: () => void;
  onBackup: () => void;
  onQuit: () => void;
};

export function buildApplicationMenu(actions: MenuActions): Menu {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'WhizPoint',
      submenu: [
        { label: 'Open POS', accelerator: 'F1', click: actions.onOpenPos },
        { label: 'Open Back Office', accelerator: 'F4', click: actions.onOpenAdmin },
        { type: 'separator' },
        { label: 'Backup & Settings', click: actions.onBackup },
        { type: 'separator' },
        { label: 'Quit', role: 'quit', click: actions.onQuit },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'WhizPoint POS documentation',
          click: () => {},
        },
      ],
    },
  ];

  return Menu.buildFromTemplate(template);
}
