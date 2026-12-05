import { DefaultAzureCredential, getBearerTokenProvider, type TokenCredential } from '@azure/identity';

// Managed identity on the Function App; az login when run locally. Used only where no key or connection string is set.
let credential: TokenCredential | undefined;
export function azureCredential(): TokenCredential {
  credential ??= new DefaultAzureCredential();
  return credential;
}

/** An Entra token for the Anthropic models in Microsoft Foundry. */
export function foundryToken(): () => Promise<string> {
  return getBearerTokenProvider(azureCredential(), 'https://ai.azure.com/.default');
}
