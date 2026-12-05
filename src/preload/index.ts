import { contextBridge } from 'electron';
import { createAgentDockApi } from './api';

contextBridge.exposeInMainWorld('agentDock', createAgentDockApi());
