import { Component, computed, inject } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { AgentDashboard } from './agent-dashboard';
import { ManagerDashboard } from './manager-dashboard';
import { RequesterDashboard } from './requester-dashboard';

/** Each role lands on the view that matches its job. */
@Component({
  selector: 'app-dashboard-page',
  imports: [ManagerDashboard, AgentDashboard, RequesterDashboard],
  template: `
    <div class="mb-6">
      <h1 class="text-2xl font-semibold tracking-tight">{{ greeting() }}, {{ firstName() }}</h1>
      <p class="mt-1 muted">{{ subtitle() }}</p>
    </div>
    @switch (auth.role()) {
      @case ('customer') {
        <app-requester-dashboard />
      }
      @case ('agent') {
        <app-agent-dashboard />
      }
      @default {
        <app-manager-dashboard />
      }
    }
  `,
})
export class DashboardPage {
  protected readonly auth = inject(AuthService);
  protected readonly firstName = computed(() => this.auth.user()?.name.split(' ')[0] ?? '');
  protected readonly greeting = computed(() => {
    const hour = new Date().getHours();
    return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  });
  protected readonly subtitle = computed(() => {
    switch (this.auth.role()) {
      case 'customer':
        return 'Here is where your requests stand.';
      case 'agent':
        return 'Your queue, ordered by what is due first.';
      default:
        return 'How the service desk is performing right now.';
    }
  });
}
