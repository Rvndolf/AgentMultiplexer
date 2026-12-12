import type { CoordinatorAvailability, CoordinatorProviderId } from '@shared/types';
import { CoordinatorError, type CoordinatorProvider } from './coordinatorProvider';

export class CoordinatorProviderRegistry {
  private readonly providers = new Map<CoordinatorProviderId, CoordinatorProvider>();

  constructor(initialProviders: CoordinatorProvider[] = []) {
    for (const provider of initialProviders) {
      this.register(provider);
    }
  }

  register(provider: CoordinatorProvider): void {
    this.providers.set(provider.id, provider);
  }

  get(providerId: CoordinatorProviderId): CoordinatorProvider | null {
    return this.providers.get(providerId) ?? null;
  }

  getOrThrow(providerId: CoordinatorProviderId): CoordinatorProvider {
    const provider = this.providers.get(providerId);
    if (!provider) {
      throw new CoordinatorError(
        'UNSUPPORTED_PROVIDER',
        `Unsupported or unregistered coordinator provider: "${providerId}".`,
        { providerId, retryable: false },
      );
    }
    return provider;
  }

  list(): CoordinatorProvider[] {
    return Array.from(this.providers.values());
  }

  async checkAllAvailability(options?: {
    testConnection?: boolean;
  }): Promise<CoordinatorAvailability[]> {
    return Promise.all(this.list().map((provider) => provider.checkAvailability(options)));
  }
}
