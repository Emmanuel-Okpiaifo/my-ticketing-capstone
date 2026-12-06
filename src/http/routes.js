export function registerApiRoutes(
  router,
  { eventService, bookingService, waitlistService, authService, checkinService },
  guards,
) {
  router.add('POST', '/api/auth/signup', async ({ body }) => ({
    statusCode: 201,
    body: await authService.signup(body),
  }));
  router.add('POST', '/api/auth/login', async ({ body }) => ({
    statusCode: 200,
    body: await authService.login(body),
  }));
  router.add('POST', '/api/checkin', async ({ request, body }) => {
    const user = guards.requireRole(request, 'staff', 'organizer');
    return {
      statusCode: 200,
      body: await checkinService.checkIn(body, user),
    };
  });
  router.add('GET', '/api/auth/me', async ({ request }) => {
    const user = guards.requireUser(request);
    return { statusCode: 200, body: await authService.me(user.id) };
  });

  router.add('POST', '/api/events', async ({ request, body }) => {
    const user = guards.requireRole(request, 'organizer');
    return { statusCode: 201, body: await eventService.create(body, user.id) };
  });
  router.add('PATCH', '/api/events/:id', async ({ request, params, body }) => {
    const user = guards.requireRole(request, 'organizer');
    return { statusCode: 200, body: await eventService.update(params.id, body, user.id) };
  });
  router.add('POST', '/api/events/:id/tiers', async ({ request, params, body }) => {
    const user = guards.requireRole(request, 'organizer');
    return { statusCode: 201, body: await eventService.addTier(params.id, body, user.id) };
  });
  router.add('POST', '/api/events/:id/publish', async ({ request, params }) => {
    const user = guards.requireRole(request, 'organizer');
    return { statusCode: 200, body: await eventService.publish(params.id, user.id) };
  });
  router.add('POST', '/api/events/:id/unpublish', async ({ request, params }) => {
    const user = guards.requireRole(request, 'organizer');
    return { statusCode: 200, body: await eventService.unpublish(params.id, user.id) };
  });
  router.add('GET', '/api/events', async ({ query }) => ({
    statusCode: 200,
    body: { events: await eventService.list(query) },
  }));
  router.add('GET', '/api/events/:id', async ({ request, params }) => {
    const user = guards.optionalUser(request);
    return {
      statusCode: 200,
      body: await eventService.get(params.id, user?.id),
    };
  });
  router.add('GET', '/api/my/events', async ({ request }) => {
    const user = guards.requireRole(request, 'organizer');
    return { statusCode: 200, body: { events: await eventService.listForOrganizer(user.id) } };
  });
  router.add('GET', '/api/my/assigned-events', async ({ request }) => {
    const user = guards.requireRole(request, 'staff');
    return { statusCode: 200, body: { events: await eventService.listForStaff(user.id) } };
  });
  router.add('GET', '/api/events/:id/staff', async ({ request, params }) => {
    const user = guards.requireRole(request, 'organizer');
    return {
      statusCode: 200,
      body: { staff: await eventService.listStaff(params.id, user.id) },
    };
  });
  router.add('POST', '/api/events/:id/staff', async ({ request, params, body }) => {
    const user = guards.requireRole(request, 'organizer');
    return {
      statusCode: 201,
      body: { staff: await eventService.assignStaff(params.id, body?.email, user.id) },
    };
  });
  router.add('DELETE', '/api/events/:id/staff/:email', async ({ request, params }) => {
    const user = guards.requireRole(request, 'organizer');
    return {
      statusCode: 200,
      body: await eventService.unassignStaff(params.id, params.email, user.id),
    };
  });

  router.add('POST', '/api/bookings', async ({ request, body }) => {
    const user = guards.requireRole(request, 'attendee');
    return { statusCode: 201, body: await bookingService.create(body, user.id) };
  });
  router.add('POST', '/api/bookings/:reference/pay', async ({ request, params, body }) => {
    const user = guards.requireRole(request, 'attendee');
    return {
      statusCode: 200,
      body: await bookingService.pay(params.reference, body, user.id),
    };
  });
  router.add('POST', '/api/bookings/:reference/cancel', async ({ request, params }) => {
    const user = guards.requireRole(request, 'attendee');
    return {
      statusCode: 200,
      body: await bookingService.cancel(params.reference, user.id),
    };
  });
  router.add('GET', '/api/bookings', async ({ request }) => {
    const user = guards.requireRole(request, 'attendee');
    return {
      statusCode: 200,
      body: { bookings: await bookingService.listForUser(user.id) },
    };
  });
  router.add('GET', '/api/bookings/:reference', async ({ request, params }) => {
    const user = guards.requireRole(request, 'attendee');
    return {
      statusCode: 200,
      body: await bookingService.getForUser(params.reference, user.id),
    };
  });
  router.add('GET', '/api/bookings/:reference/refund-preview', async ({ request, params }) => {
    const user = guards.requireRole(request, 'attendee');
    return {
      statusCode: 200,
      body: await bookingService.previewCancel(params.reference, user.id),
    };
  });

  router.add('POST', '/api/waitlist', async ({ request, body }) => {
    const user = guards.requireRole(request, 'attendee');
    return {
      statusCode: 201,
      body: await waitlistService.join(body, user.id),
    };
  });
  router.add('GET', '/api/waitlist', async ({ request }) => {
    const user = guards.requireRole(request, 'attendee');
    return {
      statusCode: 200,
      body: { entries: await waitlistService.listMine(user.id) },
    };
  });
  router.add('POST', '/api/waitlist/:id/accept', async ({ request, params }) => {
    const user = guards.requireRole(request, 'attendee');
    return {
      statusCode: 201,
      body: await waitlistService.accept(params.id, user.id),
    };
  });
}
