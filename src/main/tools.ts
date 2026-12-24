/** Built-in toolsets plus custom tools the agent can author. */
import type { AgentToolInfo, CustomTool, ToolsetStatus } from '../shared/types'
import { loadTools, saveTools } from './store'
import { listCustomTools, removeCustomTool, saveCustomTool } from './tools/custom'
import { listAgentTools } from './tools/runtime'

export async function listToolsets(): Promise<ToolsetStatus[]> {
  return loadTools()
}

export async function setToolEnabled(id: string, enabled: boolean): Promise<ToolsetStatus[]> {
  const list = await loadTools()
  const tool = list.find((t) => t.id === id)
  if (tool) tool.enabled = enabled
  await saveTools(list)
  return list
}

export async function runtimeTools(): Promise<AgentToolInfo[]> {
  return listAgentTools()
}

export async function customTools(): Promise<CustomTool[]> {
  return listCustomTools()
}

export async function saveCustom(tool: CustomTool): Promise<CustomTool> {
  return saveCustomTool(tool)
}

export async function removeCustom(id: string): Promise<void> {
  await removeCustomTool(id)
}
