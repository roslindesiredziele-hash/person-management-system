import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PersonForm } from '../components/person-form/person-form';
import { PersonTab } from '../components/person-tab/person-tab';
import { AuthService } from '../services/auth-service';

@Component({
  imports: [PersonForm, PersonTab, RouterLink],
  selector: 'app-people-page',
  template: `
    <div class="page-head">
      <div>
        <h1>People</h1>
        <p>Your people records are private to your account. Administrators can manage all records.</p>
      </div>
    </div>

    @if (auth.isLoggedIn()) {
      <section class="card" aria-label="Add a person">
        <app-person-form></app-person-form>
      </section>
    } @else {
      <p class="alert alert-info">You are browsing as a guest. <a routerLink="/login">Sign in</a> to make changes.</p>
    }

    <section class="card" aria-label="People">
      <app-person-tab></app-person-tab>
    </section>
  `,
})
export class PeoplePage {
  protected readonly auth = inject(AuthService);
}
