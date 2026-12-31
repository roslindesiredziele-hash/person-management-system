import { Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PersonService } from '../../services/person-service';
import { Person } from '../../models/person_model-Front';

@Component({
  imports: [ReactiveFormsModule],
  selector: 'app-person-form',
  styleUrl: './person-form.css',
  templateUrl: './person-form.html',
})
export class PersonForm {
  private readonly formBuilder = inject(NonNullableFormBuilder);
  private readonly personService = inject(PersonService);

  protected readonly persForm = this.formBuilder.group({
    name: ['', [Validators.required, Validators.pattern(/\S/)]],
    surname: ['', [Validators.required, Validators.pattern(/\S/)]],
    age: [0, [Validators.required, Validators.min(0), Validators.max(130), Validators.pattern(/^\d+$/)]],
    contactRole: ['owner' as 'owner' | 'vet' | 'sitter' | 'emergency'],
    phone: [''],
    email: ['', [Validators.email, Validators.maxLength(254)]],
  });

  protected submitting = false;
  protected errorMessage = '';

  onSubmit(): void {
    if (this.persForm.invalid || this.submitting) {
      this.persForm.markAllAsTouched();
      return;
    }

    const values = this.persForm.getRawValue();
    const newPerson: Person = {
      name: values.name.trim(),
      surname: values.surname.trim(),
      age: values.age,
      contactRole: values.contactRole,
      phone: values.phone.trim() || null,
      email: values.email.trim() || null,
    };

    this.submitting = true;
    this.errorMessage = '';
    this.personService.savePerson(newPerson).subscribe({
      next: () => {
        this.persForm.reset();
        this.submitting = false;
      },
      error: () => {
        this.errorMessage = 'Unable to save this person. Please try again.';
        this.submitting = false;
      },
    });
  }
}
