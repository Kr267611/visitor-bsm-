import { Body, Controller, Get, Headers, HttpCode, Module, Param, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ApprovalsModule } from '../approvals/approvals.module';
import { Public } from '../auth/roles.decorator';
import { ApiException } from '../common/api-exception';
import { parseBody, requirePhone } from '../common/parse';
import { photoInterceptor, requireJpeg } from '../storage/uploads.controller';
import { SelfCheckInService } from './self-checkin.service';

const location = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracy: z.number().min(0).max(100_000).optional(),
  })
  .optional();
const phoneBody = z.object({ phone: z.string() });
const verifyBody = z.object({ phone: z.string(), otp: z.string().regex(/^\d{6}$/), location });
const startBody = z.object({ phone: z.string(), location });
const checkInBody = z.object({
  name: z.string().trim().min(1).max(100),
  company: z.string().trim().max(100).optional(),
  /** Category of the visit, picked from the premises list. */
  purpose: z.string().trim().min(1, 'Please choose the purpose of your visit.').max(60),
  /** What the visit is about, in the visitor's own words. */
  purposeNote: z.string().trim().min(3, 'Please write a little about your visit.').max(300),
  /** Optional: without it the request goes to the reception desk. */
  hostId: z.string().uuid().optional(),
  /** A regular party picked from the list; its name becomes the visitor's company. */
  partyId: z.string().uuid().optional(),
  photoKey: z.string().min(1).max(300).optional(),
  consent: z.boolean(),
  location,
});

const partyCheckInBody = z.object({ partyId: z.string().uuid(), consent: z.boolean(), location });

/** Session header: a short-lived token from /verify, bound to one premises and one phone. */
const SESSION_HEADER = 'x-checkin-session';

@Public()
@Throttle({ default: { limit: () => Number(process.env.PUBLIC_RATE_LIMIT ?? 20), ttl: 60_000 } })
@Controller('public/premises/:business/:premises')
export class SelfCheckInController {
  constructor(private readonly service: SelfCheckInService) {}

  @Get()
  info(@Param('business') business: string, @Param('premises') premises: string) {
    return this.service.info(business, premises);
  }

  @Post('otp')
  @HttpCode(204)
  async otp(@Param('business') business: string, @Param('premises') premises: string, @Body() body: unknown) {
    await this.service.sendOtp(business, premises, requirePhone(parseBody(phoneBody, body).phone));
  }

  @Post('verify')
  @HttpCode(200)
  verify(@Param('business') business: string, @Param('premises') premises: string, @Body() body: unknown) {
    const input = parseBody(verifyBody, body);
    return this.service.verify(business, premises, requirePhone(input.phone), input.otp, input.location);
  }

  /** Without OTP (premises setting): a session for the number the visitor typed. */
  @Post('start')
  @HttpCode(200)
  start(@Param('business') business: string, @Param('premises') premises: string, @Body() body: unknown) {
    const input = parseBody(startBody, body);
    return this.service.start(business, premises, requirePhone(input.phone), input.location);
  }

  @Get('hosts')
  async hosts(
    @Param('business') business: string,
    @Param('premises') premises: string,
    @Headers(SESSION_HEADER) token: string | undefined,
    @Query('q') q = '',
  ) {
    const { p } = await this.service.session(business, premises, token);
    return this.service.hosts(p, q.trim().slice(0, 60));
  }

  /** Regular parties by name or marka. No session, so it also works when OTP is on; it never lists the whole party list. */
  @Get('parties')
  async parties(@Param('business') business: string, @Param('premises') premises: string, @Query('q') q = '') {
    return this.service.parties(business, premises, q.trim().slice(0, 60));
  }

  @Post('photo')
  @UseInterceptors(photoInterceptor())
  async photo(
    @Param('business') business: string,
    @Param('premises') premises: string,
    @Headers(SESSION_HEADER) token: string | undefined,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    const { s } = await this.service.session(business, premises, token);
    return this.service.savePhoto(s, requireJpeg(file));
  }

  @Post('check-in')
  async checkIn(
    @Param('business') business: string,
    @Param('premises') premises: string,
    @Headers(SESSION_HEADER) token: string | undefined,
    @Body() body: unknown,
  ) {
    const { p, s } = await this.service.session(business, premises, token);
    return this.service.checkIn(p, s, parseBody(checkInBody, body));
  }

  /** Regular parties: only the party and the mobile number. */
  @Post('party-check-in')
  async partyCheckIn(
    @Param('business') business: string,
    @Param('premises') premises: string,
    @Headers(SESSION_HEADER) token: string | undefined,
    @Body() body: unknown,
  ) {
    const { p, s } = await this.service.session(business, premises, token);
    return this.service.partyCheckIn(p, s, parseBody(partyCheckInBody, body));
  }

  /** Visitors never check themselves out: the guard scans their pass, so every exit is seen at the gate. Kept for pages still open. */
  @Post('check-out')
  checkOut(): never {
    throw new ApiException(403, 'FORBIDDEN', 'Please show your pass to the guard at the gate to check out.');
  }
}

@Module({
  imports: [ApprovalsModule],
  controllers: [SelfCheckInController],
  providers: [SelfCheckInService],
})
export class SelfCheckInModule {}
