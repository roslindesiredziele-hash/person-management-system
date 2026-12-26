import { faker } from '@faker-js/faker';

class Person {
    constructor(public name: string, public surname: string, public age: number, public pet?: string) {
        if (!Number.isInteger(age) || age < 0) throw new Error('Age must be a non-negative integer');
    }

    print(): void {
        console.log(`${this.name} ${this.surname} is ${this.age} years old and has ${this.pet ?? 'no'} pet`);
    }
}

async function getAnimal(): Promise<string> {
    const response = await fetch('https://<scrubbed-url-domain>/api/v1/animal/');
    if (!response.ok) {
        throw new Error(`Animal API returned HTTP ${response.status}`);
    }
    const data: unknown = await response.json();
    if (typeof data !== 'object' || data === null || !('data' in data) || !Array.isArray(data.data)) {
        throw new Error('Invalid animal API response');
    }
    const animal: unknown = data.data[0];
    if (typeof animal !== 'object' || animal === null || !('commonName' in animal) || typeof animal.commonName !== 'string' || !animal.commonName.trim()) {
        throw new Error('Invalid animal name');
    }
    return animal.commonName.trim();
}

async function main(): Promise<void> {
    const people = [new Person('Edward', 'Smith', 30), new Person('John', 'Doe', 25, 'Dog')];
    for (let i = 0; i < 20; i++) {
        const person = new Person(faker.person.firstName(), faker.person.lastName(), faker.number.int({ min: 20, max: 65 }));
        if (i % 3 !== 0) person.pet = await getAnimal();
        people.push(person);
    }
    people.forEach(person => person.print());
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
