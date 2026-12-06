import assert from 'node:assert/strict';
import test from 'node:test';
import {
  eventImageAlt,
  eventImageFile,
  eventImageUrl,
  IMAGE_BASE,
  localEventImageUrl,
} from '../public/js/eventImages.js';

test('eventImageFile picks the matching illustrative photo from title or category', () => {
  assert.equal(eventImageFile({ title: 'Developer meetup' }), 'tech.jpg');
  assert.equal(eventImageFile({ title: 'Friday music night' }), 'jazz.jpg');
  assert.equal(eventImageFile({ title: 'Community gathering', category: 'Literature' }), 'books.jpg');
  assert.equal(eventImageFile({ title: 'Books by the Bay' }), 'books.jpg');
  assert.equal(eventImageFile({ title: 'Live concert' }), 'concert.jpg');
  assert.equal(eventImageFile({ title: 'Lagos carnival' }), 'festival.jpg');
  assert.equal(eventImageFile({ title: 'Startup summit' }), 'tech.jpg');
  assert.equal(eventImageFile({ title: 'Gallery opening' }), 'art.jpg');
  assert.equal(eventImageFile({ title: 'Community celebration' }), 'general.jpg');
});

test('seed event titles use distinct photos and unknown titles keep keyword fallback', () => {
  const seedEvents = [
    ['Lagos Tech Meetup', 'tech.jpg'],
    ['Abuja Jazz Night', 'jazz.jpg'],
    ['Port Harcourt Book Fair', 'books.jpg'],
    ['Lagos Afrobeats Rooftop Live', 'concert.jpg'],
    ['Abuja Startup Summit', 'startup.jpg'],
    ['Ibadan Art & Culture Festival', 'festival.jpg'],
    ['Port Harcourt Live Concert', 'live-concert.jpg'],
    ['Benin City Reading & Literature Fair', 'literature.jpg'],
    ['Enugu Comedy Night', 'art.jpg'],
    ['Calabar Carnival Festival', 'carnival.jpg'],
    ['Kano Design & Innovation Conference', 'conference.jpg'],
  ];

  const files = seedEvents.map(([title, file]) => {
    assert.equal(eventImageFile({ title }), file);
    return file;
  });
  assert.equal(new Set(files).size, seedEvents.length);
  assert.equal(eventImageFile({ title: '  Lagos Tech Meetup  ' }), 'tech.jpg');
  assert.equal(eventImageFile({ title: 'Organizer Startup Workshop' }), 'tech.jpg');
});

test('new seed photos have descriptive alt text', () => {
  assert.match(eventImageAlt({ title: 'Abuja Startup Summit' }), /Nigerian professionals in a business meeting/);
  assert.match(eventImageAlt({ title: 'Benin City Reading & Literature Fair' }), /a man reading in a library/);
  assert.match(eventImageAlt({ title: 'Port Harcourt Live Concert' }), /a singer and band on stage at Felabration with a crowd/);
  assert.match(eventImageAlt({ title: 'Calabar Carnival Festival' }), /a Calabar Carnival dancer in a feather headdress/);
});

test('event image URLs include the ImageKit transformation and local fallback path', () => {
  const event = { title: 'Jazz night', city: 'Lagos' };
  assert.equal(IMAGE_BASE, 'https://ik.imagekit.io/emmzy26/gather-capstone/events/');
  assert.equal(
    eventImageUrl(event, 800),
    `${IMAGE_BASE}jazz.jpg?tr=w-800,q-75,f-auto`,
  );
  assert.equal(localEventImageUrl(event), '/images/events/jazz.jpg');
  assert.match(eventImageAlt(event), /Jazz night in Lagos/);
});
