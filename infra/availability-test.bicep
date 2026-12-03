// An Application Insights availability test that calls /api/health every 5 minutes. It keeps the chat's
// function host from going idle (managed functions can't run a timer trigger) and shows uptime in the portal.
// Optional: an email when the check fails.

@description('The site, without a trailing slash, e.g. https://lemon-bush-0577d5b0f.3.azurestaticapps.net')
param siteUrl string
param location string = resourceGroup().location
@description('Where to send an email when /api/health fails. Leave empty for no alert.')
param alertEmail string = ''

resource workspace 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'ask-cv-logs'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource insights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'ask-cv-insights'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: workspace.id
  }
}

resource healthTest 'Microsoft.Insights/webtests@2022-06-15' = {
  name: 'ask-cv-health'
  location: location
  kind: 'standard'
  // Links the test to the Application Insights resource in the portal.
  tags: { 'hidden-link:${insights.id}': 'Resource' }
  properties: {
    SyntheticMonitorId: 'ask-cv-health'
    Name: 'API health'
    Kind: 'standard'
    Enabled: true
    Frequency: 300
    Timeout: 30
    // A failed run is tried again before it counts, so one slow cold start sends no email.
    RetryEnabled: true
    // One location is enough to keep the host warm, and each location is billed per run.
    Locations: [{ Id: 'emea-nl-ams-azr' }]
    Request: { RequestUrl: '${siteUrl}/api/health', HttpVerb: 'GET' }
    ValidationRules: { ExpectedHttpStatusCode: 200, SSLCheck: true, SSLCertRemainingLifetimeCheck: 7 }
  }
}

resource mail 'Microsoft.Insights/actionGroups@2023-01-01' = if (!empty(alertEmail)) {
  name: 'ask-cv-mail'
  location: 'global'
  properties: {
    groupShortName: 'ask-cv'
    enabled: true
    emailReceivers: [{ name: 'owner', emailAddress: alertEmail, useCommonAlertSchema: true }]
  }
}

resource healthAlert 'Microsoft.Insights/metricAlerts@2018-03-01' = if (!empty(alertEmail)) {
  name: 'ask-cv-health-failed'
  location: 'global'
  properties: {
    description: '/api/health did not answer 200.'
    severity: 1
    enabled: true
    scopes: [healthTest.id, insights.id]
    evaluationFrequency: 'PT5M'
    windowSize: 'PT15M'
    criteria: {
      'odata.type': 'Microsoft.Azure.Monitor.WebtestLocationAvailabilityCriteria'
      webTestId: healthTest.id
      componentId: insights.id
      failedLocationCount: 1
    }
    actions: [{ actionGroupId: mail.id }]
  }
}
