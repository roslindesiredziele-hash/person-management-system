import { faker } from '@faker-js/faker';
import { db } from '../src/db.ts';

// Importing the shared database module creates any missing tables, so this script
// also works on a fresh checkout. DATABASE_PATH is honoured like in the server.
const count = process.argv[2] === undefined ? 25 : Number(process.argv[2]);

if (!Number.isInteger(count) || count <= 0) {
    console.error('Usage: npm run gfd -- <positive-number>');
    process.exit(1);
}

console.log(`Generating ${count} fake people...`);

let petCount = 0;

for (let i = 0; i < count; i++) {
    const person = await db.get<{ id: number }>(
        `
        INSERT INTO people (name, surname, age, pet)
        VALUES (?, ?, ?, ?)
        RETURNING id
        `,
        [
            faker.person.firstName(),
            faker.person.lastName(),
            faker.number.int({ min: 18, max: 65 }),
            faker.datatype.boolean()
                ? faker.animal.petName()
                : null
        ]
    );

    // Give roughly half of the people one or two registered pets.
    if (person && faker.datatype.boolean()) {
        const pets = faker.number.int({ min: 1, max: 2 });
        for (let p = 0; p < pets; p++) {
            await db.run(
                'INSERT INTO pets (name, species, breed, age, owner_id) VALUES (?, ?, ?, ?, ?)',
                [faker.animal.petName(), faker.animal.type(), null, faker.number.int({ min: 0, max: 15 }), person.id]
            );
            petCount++;
        }
    }
}

console.log(`${count} fake people and ${petCount} fake pets added successfully.`);

await db.close();
