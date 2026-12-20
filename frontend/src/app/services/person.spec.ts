import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { PersonService } from './person-service';

describe('PersonService', () => {
  let service: PersonService;

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHttpClient()],
    });
    service = TestBed.inject(PersonService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});
