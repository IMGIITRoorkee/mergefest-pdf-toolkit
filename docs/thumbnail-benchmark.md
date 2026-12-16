# Five-sample thumbnail check

I used the five PDFs in `samples/` and sent each set of five requests together through the same
local throttle: 1 Mbps shared download speed and 150 ms latency per response. The browser cache was
not involved.

| Request set | Bytes transferred | Last response finished |
| --- | ---: | ---: |
| Original PDFs | 113,808 | 1.673 s |
| Generated JPEG previews | 62,388 | 1.272 s |

That is 51,420 fewer bytes, a 45.2% reduction, and the last response finished 0.401 s sooner. These
times stop when the last response body arrives. They do not include PDF.js reading and drawing the
old previews or the browser's final paint, so treat them as transfer numbers rather than a full
screen-rendering comparison.

The images below are captures of the actual local request log, not screenshots from Chrome DevTools.
The repository has five sample PDFs, so this result is a smaller sample than the issue's 20-notice
demo.

![Before: the list requests full PDFs](thumbnail-benchmark/before.png)

![After: the list requests generated previews](thumbnail-benchmark/after.png)
