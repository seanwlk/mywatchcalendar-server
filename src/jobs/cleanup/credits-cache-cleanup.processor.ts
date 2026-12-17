import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';

@Processor('cleanup-credits-cache')
export class CreditsCacheCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(CreditsCacheCleanupProcessor.name);

  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async process(_job: Job): Promise<{ deleted: number }> {
    const result = await this.prisma.creditsCache.deleteMany({
      where: {
        expiresAt: {
          lt: new Date(),
        },
      },
    });

    this.logger.log(`Purged ${result.count} expired CreditsCache records.`);
    return { deleted: result.count };
  }
}