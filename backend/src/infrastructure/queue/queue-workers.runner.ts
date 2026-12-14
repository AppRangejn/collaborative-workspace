import { WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { DiscoveryService } from '@nestjs/core';
import { appConfig } from '../../config/index.js';

@Injectable()
export class QueueWorkersRunner implements OnApplicationBootstrap {
  private readonly logger = new Logger(QueueWorkersRunner.name);

  constructor(
    private readonly discovery: DiscoveryService,
    @Inject(appConfig.KEY) private readonly config: Pick<ConfigType<typeof appConfig>, 'queueWorkersEnabled'>,
  ) {}

  onApplicationBootstrap(): void {
    const hosts = this.discovery
      .getProviders()
      .map((wrapper) => wrapper.instance as unknown)
      .filter((instance): instance is WorkerHost => instance instanceof WorkerHost);
    if (hosts.length === 0) return;
    if (!this.config.queueWorkersEnabled) {
      this.logger.log({ event: 'queue.workers_disabled', workers: hosts.length });
      return;
    }
    for (const host of hosts) {
      const worker = host.worker;
      if (worker.isRunning()) continue;
      void worker.run().catch((error: unknown) => {
        this.logger.error({ event: 'queue.worker_failed', queue: worker.name, error: String(error) });
      });
    }
    this.logger.log({ event: 'queue.workers_started', queues: hosts.map((host) => host.worker.name) });
  }
}
