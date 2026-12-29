import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../services/auth-service';

@Component({
    selector: 'app-security-settings',
    imports: [FormsModule],
    template: `
      <section class="card">
        <h1>Account security</h1>
        <p>Manage two-factor authentication for your account.</p>

        @if (recoveryCodes().length > 0) {
          <div class="alert alert-info" role="status">
            <strong>MFA is enabled. Save these recovery codes now.</strong> Each code can be used once.
          </div>
          <ul>
            @for (code of recoveryCodes(); track code) {
              <li><code>{{ code }}</code></li>
            }
          </ul>
          <button type="button" (click)="finishSetup()">I've saved my recovery codes</button>
        } @else if (auth.user()?.mfaEnabled) {
          <p>Two-factor authentication is enabled.</p>
          <form (ngSubmit)="disable()" novalidate>
            <label for="disable-mfa-code">Current authenticator code</label>
            <input id="disable-mfa-code" name="disableCode" [(ngModel)]="code" inputmode="numeric"
              autocomplete="one-time-code" maxlength="6" required>
            <button type="submit" [disabled]="busy()">Disable MFA</button>
          </form>
        } @else if (setup()) {
          <h2>Set up your authenticator</h2>
          <p>Enter this secret manually in your authenticator app, or use the otpauth URI.</p>
          <p><strong>Secret:</strong> <code>{{ setup()!.secret }}</code></p>
          <p><strong>otpauth URI:</strong> <code>{{ setup()!.otpauthUrl }}</code></p>
          <form (ngSubmit)="enable()" novalidate>
            <label for="enable-mfa-code">Six-digit authenticator code</label>
            <input id="enable-mfa-code" name="enableCode" [(ngModel)]="code" inputmode="numeric"
              autocomplete="one-time-code" maxlength="6" required>
            <button type="submit" [disabled]="busy()">Verify and enable MFA</button>
          </form>
        } @else {
          <p>Two-factor authentication is currently disabled.</p>
          <button type="button" (click)="beginSetup()" [disabled]="busy()">Set up MFA</button>
        }

        @if (message()) { <p class="alert alert-info" role="status">{{ message() }}</p> }
        @if (error()) { <p class="alert alert-error" role="alert">{{ error() }}</p> }
      </section>
    `
})
export class SecuritySettings {
    protected readonly auth = inject(AuthService);
    private readonly router = inject(Router);

    protected readonly setup = signal<{ secret: string; otpauthUrl: string } | null>(null);
    protected readonly recoveryCodes = signal<string[]>([]);
    protected readonly busy = signal(false);
    protected readonly message = signal('');
    protected readonly error = signal('');
    protected code = '';

    protected beginSetup(): void {
        this.busy.set(true);
        this.error.set('');
        this.auth.setupMfa().subscribe({
            next: (value) => { this.setup.set(value); this.busy.set(false); },
            error: (failure: HttpErrorResponse) => this.fail(failure)
        });
    }

    protected enable(): void {
        if (!/^[0-9]{6}$/.test(this.code)) {
            this.error.set('Enter the six-digit code from your authenticator app.');
            return;
        }
        this.busy.set(true);
        this.error.set('');
        this.auth.enableMfa(this.code).subscribe({
            next: (value) => {
                this.recoveryCodes.set(value.recoveryCodes);
                this.setup.set(null);
                this.code = '';
                this.busy.set(false);
            },
            error: (failure: HttpErrorResponse) => this.fail(failure)
        });
    }

    protected disable(): void {
        if (!/^[0-9]{6}$/.test(this.code)) {
            this.error.set('Enter the six-digit code from your authenticator app.');
            return;
        }
        this.busy.set(true);
        this.error.set('');
        this.auth.disableMfa(this.code).subscribe({
            next: () => {
                this.busy.set(false);
                this.message.set('MFA disabled. Sign in again to continue.');
                this.code = '';
                void this.router.navigate(['/login']);
            },
            error: (failure: HttpErrorResponse) => this.fail(failure)
        });
    }

    protected finishSetup(): void {
        this.recoveryCodes.set([]);
        this.message.set('Recovery codes are shown only once. You will need to sign in again.');
        void this.router.navigate(['/login']);
    }

    private fail(failure: HttpErrorResponse): void {
        this.busy.set(false);
        this.error.set(failure.error?.error ?? 'Unable to update account security.');
    }
}
