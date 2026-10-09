FROM gotenberg/gotenberg:8.37.0@sha256:f29984bd1e226bf1b93ba90af06000afa8b315853e99d27b9aaa41b93f15c769
# Keep the upstream tini entrypoint. No persistent volume or customer-data logging.
CMD ["gotenberg", "--api-timeout=60s", "--api-body-limit=5MiB", "--chromium-max-concurrency=1", "--chromium-max-queue-size=4", "--chromium-disable-javascript", "--chromium-deny-private-ips", "--chromium-deny-public-ips", "--chromium-clear-cache", "--chromium-clear-cookies", "--chromium-clear-storage", "--libreoffice-disable-routes", "--api-disable-download-from", "--webhook-disable", "--log-level=error"]
