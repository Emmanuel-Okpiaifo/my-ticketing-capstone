export const IMAGE_BASE = 'https://ik.imagekit.io/emmzy26/gather-capstone/events/';

const seedImageByTitle = new Map([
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
]);

const seedImageDescriptions = new Map([
  ['startup.jpg', 'Nigerian professionals in a business meeting'],
  ['literature.jpg', 'a man reading in a library'],
  ['live-concert.jpg', 'a singer and band on stage at Felabration with a crowd'],
  ['carnival.jpg', 'a Calabar Carnival dancer in a feather headdress'],
]);

const imageGroups = [
  { words: ['tech', 'developer', 'startup', 'meetup'], file: 'tech.jpg', description: 'a speaker presenting at a technology event' },
  { words: ['jazz', 'music', 'band'], file: 'jazz.jpg', description: 'a band performing on a lit stage' },
  { words: ['book', 'reading', 'literature'], file: 'books.jpg', description: 'a reader enjoying books in a library' },
  { words: ['concert', 'live'], file: 'concert.jpg', description: 'a singer performing live on stage' },
  { words: ['festival', 'carnival'], file: 'festival.jpg', description: 'people dancing at an outdoor cultural festival' },
  { words: ['conference', 'summit', 'expo'], file: 'conference.jpg', description: 'a speaker addressing a conference audience' },
  { words: ['art', 'exhibition', 'gallery', 'comedy'], file: 'art.jpg', description: 'Nigerian art and crafts at a cultural event' },
];

export function eventImageFile(event) {
  const seedImage = seedImageByTitle.get(
    typeof event?.title === 'string' ? event.title.trim() : '',
  );
  if (seedImage) {
    return seedImage;
  }

  const keywords = `${event?.title ?? ''} ${event?.category ?? ''}`.toLocaleLowerCase();
  const match = imageGroups.find(({ words }) =>
    words.some((word) => {
      const pluralPattern = { gallery: 'galler(?:y|ies)', comedy: 'comed(?:y|ies)' }[word];
      return new RegExp(`\\b${pluralPattern ?? `${word}s?`}\\b`, 'i').test(keywords);
    })
  );
  return match?.file ?? 'general.jpg';
}

export function eventImageUrl(event, width) {
  return `${IMAGE_BASE}${eventImageFile(event)}?tr=w-${width},q-75,f-auto`;
}

export function localEventImageUrl(event) {
  return `/images/events/${eventImageFile(event)}`;
}

export function eventImageAlt(event) {
  const file = eventImageFile(event);
  const description = seedImageDescriptions.get(file) ??
    imageGroups.find((group) => group.file === file)?.description ??
    'people enjoying a colourful outdoor celebration';
  const place = event?.city ? ` in ${event.city}` : '';
  return `Illustrative photo of ${description} for ${event?.title ?? 'an event'}${place}.`;
}

export function attachEventImageFallback(image, event) {
  image.addEventListener('error', () => {
    image.src = localEventImageUrl(event);
  }, { once: true });
}
