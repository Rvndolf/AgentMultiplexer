import type { ProviderId, ProviderInfo } from '@shared/types';
import { AntigravityAdapter } from './antigravityAdapter';
import { GeminiCliAdapter } from './geminiAdapter';
import { OpenCodeAdapter } from './opencodeAdapter';
import type { ProviderAdapter } from './providerAdapter';

export class ProviderRegistry {
  private readonly adapters = new Map<ProviderId, ProviderAdapter>();

  constructor(initialAdapters: ProviderAdapter[] = []) {
    for (const adapter of initialAdapters) {
      this.register(adapter);
    }
  }

  static createDefault(): ProviderRegistry {
    return new ProviderRegistry([
      new AntigravityAdapter(),
      new GeminiCliAdapter(),
      new OpenCodeAdapter(),
    ]);
  }

  register(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.providerId, adapter);
  }

  get(providerId: ProviderId): ProviderAdapter | null {
    return this.adapters.get(providerId) ?? null;
  }

  getOrThrow(providerId: ProviderId): ProviderAdapter {
    const adapter = this.adapters.get(providerId);
    if (!adapter) {
      throw new Error(`Unsupported or unregistered provider: ${providerId}`);
    }
    return adapter;
  }

  listAdapters(): ProviderAdapter[] {
    return Array.from(this.adapters.values());
  }

  async detectAll(customPaths: Partial<Record<ProviderId, string>> = {}): Promise<ProviderInfo[]> {
    return Promise.all(
      this.listAdapters().map((adapter) => adapter.detectCli(customPaths[adapter.providerId])),
    );
  }
}
