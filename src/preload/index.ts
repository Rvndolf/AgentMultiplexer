import { contextBridge } from 'electron';
import { createAgentMultiplexerApi } from './api';

contextBridge.exposeInMainWorld('agentMultiplexer', createAgentMultiplexerApi());
