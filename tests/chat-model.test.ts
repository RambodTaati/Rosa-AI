import { describe, expect, it } from 'vitest'
import {
  isLocalEngineModel,
  withoutForeignLocalFlag,
  modelRouteLabel,
  pickNewChatModel,
  shouldRetargetLocalSession,
  unreachableMessage
} from '../src/shared/chat-model'
import { strataModelId } from '../src/shared/strata'

describe('chat model selection', () => {
  it('uses the last picked model, then the default, and never invents rosa-local', () => {
    expect(
      pickNewChatModel({
        lastModelId: 'qwen4-35b-a3b-ud-q6_k_xl',
        defaultModelId: 'rosa-local',
        availableIds: ['rosa-local', 'qwen4-35b-a3b-ud-q6_k_xl']
      })
    ).toBe('qwen4-35b-a3b-ud-q6_k_xl')
    expect(pickNewChatModel({ defaultModelId: 'qwen4-35b-a3b-ud-q6_k_xl' })).toBe('qwen4-35b-a3b-ud-q6_k_xl')
    expect(pickNewChatModel({})).toBe('')
  })

  it('retargets a rosa-local session when the local engine has no model loaded', () => {
    expect(
      shouldRetargetLocalSession({
        sessionModelId: 'rosa-local',
        defaultModelId: 'qwen4-35b-a3b-ud-q6_k_xl',
        engineRunning: false,
        engineModelLoaded: false
      })
    ).toBe(true)
    expect(
      shouldRetargetLocalSession({
        sessionModelId: 'rosa-local',
        defaultModelId: 'qwen4-35b-a3b-ud-q6_k_xl',
        engineRunning: true,
        engineModelLoaded: true
      })
    ).toBe(false)
  })

  it('names the URL in the Persian connection error', () => {
    expect(unreachableMessage('http://127.0.0.1:8757/v1', 'fa')).toContain('http://127.0.0.1:8757/v1')
    expect(unreachableMessage('http://127.0.0.1:8757/v1', 'fa')).not.toBe('fetch failed')
    expect(isLocalEngineModel('rosa-local')).toBe(true)
    expect(isLocalEngineModel('qwen4-35b-a3b-ud-q6_k_xl', { id: 'qwen4-35b-a3b-ud-q6_k_xl', providerId: 'strata' })).toBe(false)
    expect(
      isLocalEngineModel('qwen4-35b-a3b-ud-q6_k_xl', {
        id: 'qwen4-35b-a3b-ud-q6_k_xl',
        providerId: 'strata',
        local: true
      })
    ).toBe(false)
    expect(isLocalEngineModel('rosa-local', { id: 'rosa-local', providerId: 'rosa-engine', local: true })).toBe(true)
    expect(isLocalEngineModel('remote-qwen', { id: 'remote-qwen', providerId: 'office', local: true })).toBe(false)
    expect(withoutForeignLocalFlag({ id: 'qwen4', name: 'Qwen4', providerId: 'strata', local: true }).local).toBeUndefined()
    expect(withoutForeignLocalFlag({ id: 'rosa-local', name: 'Rosa', providerId: 'rosa-engine', local: true }).local).toBe(true)
    expect(modelRouteLabel({ name: 'Qwen4', providerName: 'Strata', url: 'http://127.0.0.1:8080/v1' })).toBe(
      'Qwen4 · Strata · http://127.0.0.1:8080/v1'
    )
    expect(strataModelId('qwen4-35b-a3b-ud-q6_k_xl')).toBe('qwen4-35b-a3b-ultra')
    expect(modelRouteLabel({ name: 'Rosa Local Engine', providerName: '', url: 'http://127.0.0.1:8757' })).toBe(
      'Rosa Local Engine · http://127.0.0.1:8757'
    )
  })
})
