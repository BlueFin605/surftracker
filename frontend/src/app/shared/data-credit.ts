import { Component } from '@angular/core';

/** The credit Open-Meteo's licence asks for, and the caution its tide data needs. Goes on every page that shows conditions. */
@Component({
  selector: 'app-data-credit',
  template: `
    <p class="muted" data-testid="data-credit">
      Conditions from <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a>
      (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>).
      They are modelled for a wide area. Do not use the tide for navigation.
    </p>
  `,
})
export class DataCredit {}
