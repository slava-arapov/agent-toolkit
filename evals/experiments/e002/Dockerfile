FROM toolkit-e001 AS harness
FROM toolkit-r01
COPY --from=harness /app /app
WORKDIR /app
ENV PATH="/app/node_modules/.bin:${PATH}" PROMPTFOO_DISABLE_TELEMETRY=1
USER node
