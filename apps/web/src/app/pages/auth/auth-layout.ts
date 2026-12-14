import { Component } from '@angular/core';
import { Activity, BellRing, LucideAngularModule, ShieldCheck, Sparkles } from 'lucide-angular';

/** Two-column frame for the sign-in pages: product story on the left, form on the right. */
@Component({
  selector: 'app-auth-layout',
  imports: [LucideAngularModule],
  template: `
    <div class="grid min-h-screen lg:grid-cols-2">
      <section class="relative hidden overflow-hidden bg-slate-900 px-12 py-14 text-white lg:flex lg:flex-col">
        <div class="flex items-center gap-2.5">
          <img src="favicon.svg" alt="" class="size-9" />
          <span class="text-xl font-semibold tracking-tight">FlowDesk</span>
        </div>
        <div class="my-auto max-w-md">
          <h1 class="text-4xl leading-tight font-semibold tracking-tight">Every request, from raised to resolved, in real time.</h1>
          <p class="mt-4 text-slate-300">A service desk with approvals, SLA tracking, live updates and AI triage built in.</p>
          <ul class="mt-10 space-y-5">
            @for (f of features; track f.title) {
              <li class="flex gap-4">
                <span class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/10"><lucide-icon [img]="f.icon" class="size-5" /></span>
                <span>
                  <span class="block font-medium">{{ f.title }}</span>
                  <span class="block text-sm text-slate-400">{{ f.text }}</span>
                </span>
              </li>
            }
          </ul>
        </div>
        <p class="text-xs text-slate-500">Built with Angular, Node.js, PostgreSQL, Socket.IO and Claude.</p>
      </section>
      <section class="flex items-center justify-center px-6 py-12">
        <div class="w-full max-w-sm">
          <div class="mb-8 flex items-center gap-2.5 lg:hidden">
            <img src="favicon.svg" alt="" class="size-8" />
            <span class="text-lg font-semibold">FlowDesk</span>
          </div>
          <ng-content />
        </div>
      </section>
    </div>
  `,
})
export class AuthLayout {
  protected readonly features = [
    { icon: Sparkles, title: 'AI triage', text: 'Claude suggests the category, priority and a first reply.' },
    { icon: ShieldCheck, title: 'Approval workflow', text: 'Access and billing requests wait for a manager’s sign-off.' },
    { icon: BellRing, title: 'Live everywhere', text: 'Status changes and notifications arrive instantly.' },
    { icon: Activity, title: 'SLA tracking', text: 'Warnings before deadlines, alerts on breaches, clear reports.' },
  ];
}
