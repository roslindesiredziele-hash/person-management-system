import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuthService } from '../../services/auth-service';

@Component({
  imports: [FormsModule],
  selector: 'app-login',
  templateUrl: './login.html',
  styleUrl: './login.css',
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  protected readonly mode = signal<'login' | 'register'>('login');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected username = '';
  protected password = '';

  protected setMode(mode: 'login' | 'register'): void {
    this.mode.set(mode);
    this.error.set('');
  }

  protected submit(): void {
    const username = this.username.trim();
    if (username.length < 3 || this.password.length < 8) {
      this.error.set('Username needs at least 3 characters and the password at least 8.');
      return;
    }

    this.busy.set(true);
    this.error.set('');

    const request = this.mode() === 'login'
      ? this.auth.login(username, this.password)
      : this.auth.register(username, this.password);

    request.subscribe({
      next: () => {
        this.busy.set(false);
        void this.router.navigate(['/people']);
      },
      error: (failure: HttpErrorResponse) => {
        this.busy.set(false);
        this.error.set(failure.error?.error ?? 'Unable to reach the server. Please try again.');
      },
    });
  }
}
