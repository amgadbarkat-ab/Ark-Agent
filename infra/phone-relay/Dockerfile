# BlackArk phone relay (#109). Bun only; no packages are installed.
FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643
WORKDIR /app
COPY relay.ts lines.ts ./
RUN mkdir -p /data && chown bun:bun /data
USER bun
ENV PORT=8080 RELAY_LINES_FILE=/data/lines.json
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD bun -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "relay.ts"]
