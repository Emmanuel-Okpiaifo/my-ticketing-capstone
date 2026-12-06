import { randomBytes } from 'node:crypto';
import {
  addTier,
  createEvent,
  createStore,
  publishEvent,
} from '../src/domain/inventory.js';
import { DATABASE_PATH } from '../src/config.js';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { createSQLiteRepository } from '../src/repositories/sqlite.js';
import { hashPassword } from '../src/lib/password.js';

const database = openDatabase(DATABASE_PATH);

try {
  const repository = createSQLiteRepository(database);
  const existingEvents = await repository.listEvents();
  const seedEvents = [
    {
      title: 'Lagos Tech Meetup',
      city: 'Lagos',
      venue: 'Landmark Centre',
      description: 'Spend an evening with Lagos builders, designers, and curious technologists. The programme mixes short, practical lightning talks with live product demos and plenty of time to meet people working on ideas across the city.',
      date: '2027-03-20T17:00:00Z',
      tierName: 'General',
      priceCents: 500000,
      capacity: 100,
    },
    {
      title: 'Abuja Jazz Night',
      city: 'Abuja',
      venue: 'City Arts Hall',
      description: 'Settle in for a relaxed night of live jazz led by local musicians. Expect soulful vocals, expressive saxophone and piano, and a welcoming room where music lovers can enjoy the sets together.',
      date: '2027-05-14T19:00:00Z',
      tierName: 'Standard',
      priceCents: 350000,
      capacity: 80,
    },
    {
      title: 'Port Harcourt Book Fair',
      city: 'Port Harcourt',
      venue: 'Rivers Convention Centre',
      description: 'Meet writers, readers, and independent publishers at a full day celebrating books and storytelling. Browse local collections, hear readings from contemporary authors, and join conversations about the stories shaping Nigerian literature.',
      date: '2027-08-07T10:00:00Z',
      tierName: 'Entry',
      priceCents: 150000,
      capacity: 120,
    },
    {
      title: 'Lagos Afrobeats Rooftop Live',
      city: 'Lagos',
      venue: 'Eko Hotels Sky Deck',
      description: 'Take in the Lagos skyline as the evening moves from golden hour into a lively night of Afrobeats. Live performers and a guest DJ bring familiar rhythms and new sounds together in an open-air rooftop setting.',
      date: '2027-04-03T18:00:00Z',
      tierName: 'Early Bird',
      priceCents: 450000,
      capacity: 150,
    },
    {
      title: 'Abuja Startup Summit',
      city: 'Abuja',
      venue: 'Abuja Continental Hotel',
      description: 'A practical gathering for founders, early-stage teams, and people building the next generation of African businesses. The day features focused talks, startup showcases, and conversations on funding, product, and growing a company.',
      date: '2027-04-24T08:30:00Z',
      tierName: 'Delegate',
      priceCents: 250000,
      capacity: 240,
    },
    {
      title: 'Ibadan Art & Culture Festival',
      city: 'Ibadan',
      venue: 'Agodi Gardens',
      description: 'Explore a lively celebration of Ibadan’s creative community, with visual art, craft, music, and cultural performances throughout the day. Meet local makers, discover new work, and enjoy an outdoor programme designed for all ages.',
      date: '2027-06-12T12:00:00Z',
      tierName: 'General',
      priceCents: 200000,
      capacity: 300,
    },
    {
      title: 'Port Harcourt Live Concert',
      city: 'Port Harcourt',
      venue: 'Aztech Arcum',
      description: 'Join a high-energy evening of live music in Port Harcourt. A mix of regional performers and emerging acts bring distinct sounds to the stage, with a full concert programme built for singing along and sharing the night.',
      date: '2027-07-24T17:00:00Z',
      tierName: 'General',
      priceCents: 600000,
      capacity: 500,
    },
    {
      title: 'Benin City Reading & Literature Fair',
      city: 'Benin City',
      venue: 'University of Benin Auditorium',
      description: 'A welcoming meeting place for readers, students, and literature fans. The programme includes author readings, discussions about contemporary writing, and time to discover books and voices from across Nigeria.',
      date: '2027-08-21T09:00:00Z',
      tierName: 'Entry',
      priceCents: 100000,
      capacity: 180,
    },
    {
      title: 'Enugu Comedy Night',
      city: 'Enugu',
      venue: 'Michael Okpara Square',
      description: 'Make room for a night of stand-up comedy and sharp stories from the stage. A lineup of comics brings observations about everyday life, family, and city living, with an upbeat shared-room atmosphere from start to finish.',
      date: '2027-09-11T18:00:00Z',
      tierName: 'Standard',
      priceCents: 300000,
      capacity: 220,
    },
    {
      title: 'Calabar Carnival Festival',
      city: 'Calabar',
      venue: 'U. J. Esuene Stadium',
      description: 'Celebrate colour, rhythm, and community at a full-day carnival gathering. Expect a festive programme of dance, music, costumes, and performances that highlights Calabar’s joyful cultural energy.',
      date: '2027-11-20T14:00:00Z',
      tierName: 'General',
      priceCents: 750000,
      capacity: 700,
    },
    {
      title: 'Kano Design & Innovation Conference',
      city: 'Kano',
      venue: 'Bristol Palace Hotel',
      description: 'A conference for people shaping digital products, services, and businesses. Hear practical talks on design and innovation, explore product demonstrations, and connect with peers working across technology and creative industries.',
      date: '2027-12-04T08:00:00Z',
      tierName: 'General',
      priceCents: 350000,
      capacity: 160,
    },
  ];

  if (existingEvents.length === 0) {
    const seedPassword = process.env.SEED_PASSWORD || randomBytes(18).toString('base64url');
    if (!process.env.SEED_PASSWORD) {
      console.log(`Generated seed password (shown once): ${seedPassword}`);
    }

    const users = [
      { id: 'seed-organizer', name: 'Seed Organizer', email: 'organizer@example.test', role: 'organizer' },
      { id: 'seed-attendee', name: 'Seed Attendee', email: 'attendee@example.test', role: 'attendee' },
      { id: 'seed-staff', name: 'Seed Staff', email: 'staff@example.test', role: 'staff' },
    ];
    for (const user of users) {
      user.passwordHash = await hashPassword(seedPassword);
      await repository.insertUser(user);
    }
  }

  const seedOrganizer = await repository.findUserById('seed-organizer');
  const seededStaff = await repository.findUserByEmail('staff@example.test');
  if (seedOrganizer?.role !== 'organizer' || seededStaff?.role !== 'staff') {
    console.log('Seed events skipped; the seed organizer and staff accounts are required.');
  } else {
    const storedEvents = await repository.listEvents();
    const knownTitles = new Set(storedEvents.map((event) => event.title));
    const seedDetailsByTitle = new Map(seedEvents.map((event) => [event.title, event]));
    let addedCount = 0;
    let updatedCount = 0;
    for (const event of storedEvents) {
      if (event.organizerId === seedOrganizer.id) {
        await repository.assignStaffToEvent(event.id, seededStaff.id);
        const seedDetails = seedDetailsByTitle.get(event.title);
        if (seedDetails && event.description !== seedDetails.description) {
          event.description = seedDetails.description;
          await repository.saveEvent(event);
          updatedCount += 1;
        }
      }
    }

    for (const details of seedEvents) {
      if (knownTitles.has(details.title)) {
        continue;
      }
      const store = createStore();
      const event = createEvent(store, details);
      event.organizerId = seedOrganizer.id;
      await repository.saveEvent(event);
      const tier = addTier(store, event.id, {
        name: details.tierName,
        priceCents: details.priceCents,
        capacity: details.capacity,
      });
      await repository.saveTier(event.id, tier);
      publishEvent(store, event.id);
      await repository.saveEvent(event);
      await repository.assignStaffToEvent(event.id, seededStaff.id);
      console.log(`Seeded event ${event.id} with tier ${tier.id}.`);
      knownTitles.add(details.title);
      addedCount += 1;
    }
    if (addedCount > 0) {
      console.log(`Added ${addedCount} seed events.`);
    } else if (updatedCount > 0) {
      console.log(`Updated descriptions for ${updatedCount} seed events.`);
    } else {
      console.log('Seed events are already up to date.');
    }
  }
} finally {
  closeDatabase(database);
}
