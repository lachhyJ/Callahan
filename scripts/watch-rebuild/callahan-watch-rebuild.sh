#!/bin/bash
# Mac-side forced command for the Callahan watch-rebuild SSH key. Install as
# ~/callahan-watch-rebuild.sh (chmod +x). Takes no input; queues one fixed
# Remote Control thread in ~/Projects/Callahan through Moxie's existing queue.
exec "$HOME/moxie-enqueue.sh" session \
  "The Garmin watch token needs rebuilding. Run scripts/garmin-watch-token/bake-and-build.sh, and when it succeeds tell me that the files in Desktop/Copy to watch are ready to copy to the watch with OpenMTP. Do nothing else." \
  "" Callahan sonnet low
