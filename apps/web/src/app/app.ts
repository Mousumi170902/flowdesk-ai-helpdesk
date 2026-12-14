import { Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';
import { CircleAlert, CircleCheck, Info, LucideAngularModule, X } from 'lucide-angular';
import { ToastService } from './core/toast.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink, LucideAngularModule],
  template: `
    <router-outlet />
    <div class="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex flex-col items-end gap-2 p-4 sm:p-6" aria-live="polite">
      @for (toast of toasts.toasts(); track toast.id) {
        <div class="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
          <lucide-icon
            [img]="toast.kind === 'error' ? icons.CircleAlert : toast.kind === 'success' ? icons.CircleCheck : icons.Info"
            class="mt-0.5 size-5 shrink-0"
            [class]="toast.kind === 'error' ? 'text-rose-600' : toast.kind === 'success' ? 'text-emerald-600' : 'text-brand-600'"
          />
          <div class="min-w-0 flex-1">
            @if (toast.link) {
              <a [routerLink]="toast.link" (click)="toasts.dismiss(toast.id)" class="text-sm font-medium text-slate-900 hover:underline">{{ toast.title }}</a>
            } @else {
              <p class="text-sm font-medium text-slate-900">{{ toast.title }}</p>
            }
            @if (toast.body) {
              <p class="mt-0.5 truncate text-sm text-slate-500">{{ toast.body }}</p>
            }
          </div>
          <button type="button" class="text-slate-400 hover:text-slate-600" (click)="toasts.dismiss(toast.id)" aria-label="Dismiss">
            <lucide-icon [img]="icons.X" class="size-4" />
          </button>
        </div>
      }
    </div>
  `,
})
export class App {
  protected readonly toasts = inject(ToastService);
  protected readonly icons = { CircleAlert, CircleCheck, Info, X };
}
