
import 'dotenv/config';
import { faker } from '@faker-js/faker';
import { db } from '../src/db.ts';

const GENERATOR_USER_ID = Number(process.env.GENERATOR_USER_ID ?? '1');

interface GeneratedPet {
    name: string;
    species: string;
}

class Person {
    constructor(
        public name: string,
        public surname: string,
        public age: number,
        public pet?: GeneratedPet
    ) {
        if (!Number.isInteger(age) || age < 0) {
            throw new Error('Age must be a non-negative integer');
        }
    }

    print(): void {
        console.log(
            `${this.name} ${this.surname} is ${this.age} years old and has ${this.pet?.species ?? 'no'} pet`
        );
    }
}

async function getAnimal(): Promise<string> {
    const animalApiUrl = process.env.ANIMAL_API_URL;

    if (!animalApiUrl) {
        throw new Error('ANIMAL_API_URL is not configured');
    }

    const response = await fetch(animalApiUrl);

    if (!response.ok) {
        throw new Error(`Animal API returned HTTP ${response.status}`);
    }

    const data: unknown = await response.json();

    if (
        typeof data !== 'object' ||
        data === null ||
        !('data' in data) ||
        !Array.isArray(data.data) ||
        data.data.length === 0
    ) {
        throw new Error('Invalid animal API response');
    }

    const animal: unknown = data.data[0];

    if (
        typeof animal !== 'object' ||
        animal === null ||
        !('commonName' in animal) ||
        typeof animal.commonName !== 'string' ||
        !animal.commonName.trim()
    ) {
        throw new Error('Invalid animal name');
    }

    return animal.commonName.trim();
}

async function generatePeople(): Promise<Person[]> {
    const people: Person[] = [
        new Person('Edward', 'Smith', 30),
        new Person('John', 'Doe', 25, {
            name: 'Dog',
            species: 'dog'
        })
    ];

    for (let i = 0; i < 20; i++) {
        const person = new Person(
            faker.person.firstName(),
            faker.person.lastName(),
            faker.number.int({ min: 20, max: 65 })
        );

        if (i % 3 !== 0) {
            const species = await getAnimal();

            person.pet = {
                name: faker.person.firstName(),
                species
            };
        }

        people.push(person);
    }

    return people;
}

async function main(): Promise<void> {
    if (!Number.isSafeInteger(GENERATOR_USER_ID) || GENERATOR_USER_ID <= 0) {
        throw new Error('GENERATOR_USER_ID must be a positive integer');
    }

    try {
        const user = await db.get<{ id: number }>(
            'SELECT id FROM users WHERE id = ?',
            GENERATOR_USER_ID
        );

        if (!user) {
            throw new Error(`User ID ${GENERATOR_USER_ID} does not exist`);
        }

        // Fetch API data before opening the database transaction.
        const people = await generatePeople();

        let peopleInserted = 0;
        let petsInserted = 0;

        await db.exec('BEGIN IMMEDIATE');

        try {
            for (const person of people) {
                const createdPerson = await db.get<{ id: number }>(
                    `INSERT INTO people
                     (name, surname, age, pet, created_by)
                     VALUES (?, ?, ?, NULL, ?)
                     RETURNING id`,
                    [
                        person.name,
                        person.surname,
                        person.age,
                        GENERATOR_USER_ID
                    ]
                );

                if (!createdPerson) {
                    throw new Error('Failed to insert person');
                }

                peopleInserted++;

                if (person.pet) {
                    await db.run(
                        `INSERT INTO pets
                         (name, species, breed, age, owner_id, created_by)
                         VALUES (?, ?, NULL, NULL, ?, ?)`,
                        [
                            person.pet.name,
                            person.pet.species,
                            createdPerson.id,
                            GENERATOR_USER_ID
                        ]
                    );

                    petsInserted++;
                }
            }

            await db.exec('COMMIT');
        } catch (error) {
            await db.exec('ROLLBACK');
            throw error;
        }

        console.log('Database seeding completed.');
        console.log(`People inserted: ${peopleInserted}`);
        console.log(`Pets inserted: ${petsInserted}`);

        people.forEach(person => person.print());
    } finally {
        await db.close();
    }
}

main().catch(error => {
    console.error('Generator failed:', error);
    process.exitCode = 1;
});
