// The API as an Azure Container App, in the same region as Foundry (Sweden Central), with what it needs:
// Log Analytics, a Container Apps environment, table storage, and a managed identity instead of storage and model keys.
// Deploy once into a new resource group (see the README, "Running the API in Container Apps"); later deploys only swap the image.

param location string = resourceGroup().location
@description('The API image, e.g. ghcr.io/jenscocquyt/ask-cv-api:latest')
param image string
@description('Sites that may call the API from the browser, comma-separated, e.g. https://jenscocquyt.dev')
param allowedOrigins string
@description('The Foundry resource that hosts Haiku and Decision-1.1, and its resource group.')
param foundryName string = 'ask-cv-resource'
param foundryResourceGroup string = 'ask-cv'
param decisionEndpoint string
@secure()
param decisionApiKey string
@secure()
param chatSecret string
@secure()
param turnstileSecretKey string
@description('Off until the frontend points here.')
param chatEnabled bool = false
@description('1 keeps one replica warm (about $4 a month at the idle rate); 0 scales to zero, and a cold start then takes about 50 s.')
@minValue(0)
param minReplicas int = 0

var name = 'ask-cv-api'

resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: '${name}-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
    // Caps ingestion at about 100 MB a day, so logs can't run up a bill.
    workspaceCapping: { dailyQuotaGb: json('0.1') }
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'askcv${uniqueString(resourceGroup().id)}'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    // The nightly purge workflow still uses a connection string.
    allowSharedKeyAccess: true
  }
}

resource env 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${name}-env'
  location: location
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: { customerId: logs.properties.customerId, sharedKey: logs.listKeys().primarySharedKey }
    }
  }
}

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: name
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    managedEnvironmentId: env.id
    configuration: {
      // Ingress cuts a request at 240 seconds, far above a question's deadline.
      ingress: { external: true, targetPort: 8080, transport: 'auto', allowInsecure: false }
      secrets: [
        { name: 'decision-api-key', value: decisionApiKey }
        { name: 'chat-secret', value: chatSecret }
        { name: 'turnstile-secret-key', value: turnstileSecretKey }
      ]
    }
    template: {
      containers: [
        {
          name: 'api'
          image: image
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: [
            { name: 'CHAT_ENABLED', value: chatEnabled ? 'true' : 'false' }
            { name: 'ALLOWED_ORIGINS', value: allowedOrigins }
            { name: 'STORAGE_ACCOUNT_URL', value: storage.properties.primaryEndpoints.table }
            { name: 'ANTHROPIC_FOUNDRY_RESOURCE', value: foundryName }
            { name: 'DECISION_ENDPOINT', value: decisionEndpoint }
            { name: 'DECISION_API_KEY', secretRef: 'decision-api-key' }
            { name: 'CHAT_SECRET', secretRef: 'chat-secret' }
            { name: 'TURNSTILE_SECRET_KEY', secretRef: 'turnstile-secret-key' }
          ]
          // /api/health checks the process only, on purpose: a Foundry or storage outage shouldn't restart replicas.
          probes: [
            { type: 'Readiness', httpGet: { path: '/api/health', port: 8080 }, periodSeconds: 10 }
            { type: 'Liveness', httpGet: { path: '/api/health', port: 8080 }, periodSeconds: 30, failureThreshold: 3 }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicas
        maxReplicas: 2
        rules: [{ name: 'http', http: { metadata: { concurrentRequests: '20' } } }]
      }
    }
  }
}

// Storage Table Data Contributor: the API reads and writes its tables without a key.
resource tables 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, app.id, 'tables')
  scope: storage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '0a9a7e1f-b9d0-4cc4-a60d-0319b160aaa3')
    principalId: app.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

// Azure AI User on the Foundry resource: Haiku is called with an Entra token instead of a key.
module foundry 'modules/foundry-role.bicep' = {
  name: 'foundry-role'
  scope: resourceGroup(foundryResourceGroup)
  params: { foundryName: foundryName, principalId: app.identity.principalId }
}

output apiUrl string = 'https://${app.properties.configuration.ingress.fqdn}'
output storageAccount string = storage.name
