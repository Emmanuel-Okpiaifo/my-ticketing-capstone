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
