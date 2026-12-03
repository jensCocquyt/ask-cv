// Calls /api/health every 10 minutes, so the chat's function host doesn't go idle and cold-start on the next question.
// Managed functions on Static Web Apps can't run a timer trigger, so a Logic App (Consumption) does it: about 4,500 runs a month, a few cents.

@description('The site, without a trailing slash, e.g. https://lemon-bush-0577d5b0f.3.azurestaticapps.net')
param siteUrl string
param location string = resourceGroup().location
// The host unloads after about 20 idle minutes.
param minutes int = 10

resource keepWarm 'Microsoft.Logic/workflows@2019-05-01' = {
  name: 'ask-cv-keep-warm'
  location: location
  properties: {
    state: 'Enabled'
    definition: {
      '$schema': 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#'
      contentVersion: '1.0.0.0'
      triggers: {
        every: {
          type: 'Recurrence'
          recurrence: { frequency: 'Minute', interval: minutes }
        }
      }
      actions: {
        ping: {
          type: 'Http'
          // No retries: the next run is only minutes away.
          inputs: { method: 'GET', uri: '${siteUrl}/api/health', retryPolicy: { type: 'none' } }
        }
      }
    }
  }
}
