# Test only: Opus-MT (Helsinki-NLP) models, compressed to int8 with CTranslate2.
# Stage 1 downloads and converts (needs PyTorch); stage 2 runs them with CTranslate2 only.
FROM python:3.12-slim AS convert
RUN pip install --no-cache-dir torch==2.5.1 --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir transformers==4.46.3 sentencepiece==0.2.0 ctranslate2==4.6.0 sacremoses
RUN for p in en-es es-en en-ru ru-en en-hy hy-en; do \
      ct2-transformers-converter --model Helsinki-NLP/opus-mt-$p --output_dir /models/$p \
        --quantization int8 --copy_files source.spm target.spm || exit 1; \
    done

FROM python:3.12-slim
RUN pip install --no-cache-dir ctranslate2==4.6.0 sentencepiece==0.2.0
COPY --from=convert /models /models
COPY bench.py samples.json /app/
WORKDIR /app
CMD ["python", "bench.py"]
