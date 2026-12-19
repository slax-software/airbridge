import { app, BrowserWindow, ipcMain, shell } from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { startAirBridge } from '../src/server.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

let bridge = null
let win = null

async function createWindow() {
  bridge = await startAirBridge({
    dataDir: path.join(app.getPath('userData'), 'data'),
  })

  win = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 560,
    minHeight: 420,
    frame: false,
    show: false,
    backgroundColor: '#1e1e20',
    title: 'AirBridge',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  win.once('ready-to-show', () => win.show())
  win.loadURL(bridge.url)

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })

  win.on('closed', () => {
    win = null
  })
}

ipcMain.on('window:minimize', () => win?.minimize())
ipcMain.on('window:maximize', () => {
  if (!win) return
  if (win.isMaximized()) win.unmaximize()
  else win.maximize()
})
ipcMain.on('window:close', () => win?.close())
ipcMain.on('file:reveal', (_event, filePath) => {
  if (typeof filePath === 'string' && filePath) shell.showItemInFolder(filePath)
})

app.whenReady().then(createWindow)

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

app.on('window-all-closed', () => {
  bridge?.close()
  app.quit()
})

app.on('before-quit', () => {
  bridge?.close()
})
