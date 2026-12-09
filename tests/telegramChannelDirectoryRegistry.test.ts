/**
 * idaria ADR 0446 — the kernel's `channelDirectoryRegistry@1` binds an entry
 * to the calling plugin and refuses a channel type the plugin does not hold.
 * A refusal costs the `/operator/channels` rows, not the activation.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import type { ChannelDirectoryRegistry, ChannelKeyDirectory } from '@idaria/channel-sdk';
import { PluginServiceRefusedError } from '@idaria/plugin-api';
import { registerChannelDirectory } from '@idaria/channel-telegram';

const directory: ChannelKeyDirectory = {
  channelType: 'telegram',
  originPluginId: '@idaria/channel-telegram',
  listKeys: async () => [],
};

function registry(register: ChannelDirectoryRegistry['register']): ChannelDirectoryRegistry {
  return { register, unregister: () => undefined };
}

describe('ADR 0446 — registering the Telegram channel directory', () => {
  it('answers true when the registry takes the directory', () => {
    const taken: ChannelKeyDirectory[] = [];
    assert.equal(registerChannelDirectory(registry((d) => void taken.push(d)), directory), true);
    assert.deepEqual(taken, [directory]);
  });

  it('answers false when the registry refuses the channel type', () => {
    const refusing = registry(() => {
      throw new PluginServiceRefusedError('channelDirectoryRegistry', 'register', '@idaria/channel-telegram');
    });
    assert.equal(registerChannelDirectory(refusing, directory), false);
  });

  it('answers false for a refusal from another copy of the SDK (code only)', () => {
    const refusing = registry(() => {
      throw Object.assign(new Error('refused'), { code: 'plugin_service.refused' });
    });
    assert.equal(registerChannelDirectory(refusing, directory), false);
  });

  it('lets any other error through', () => {
    const failing = registry(() => {
      throw new Error('registry down');
    });
    assert.throws(() => registerChannelDirectory(failing, directory), /registry down/);
  });
});
