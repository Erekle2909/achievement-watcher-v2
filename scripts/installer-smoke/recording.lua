-- This script is loaded only by the acceptance test's private portable OBS
-- scene collection. Its files are next to this fixture, outside all user profiles.
local obs = obslua
local dir = script_path()
local requested = false
local stopping = false

local function note(event, frames)
  local f = assert(io.open(dir .. 'recording.events', 'a'))
  f:write(string.format('%s,%d,%d\n', event, os.time(), frames or 0))
  f:close()
end

local function current_scene()
  local source = obs.obs_frontend_get_current_scene()
  if source == nil then return false end
  local matches = obs.obs_source_get_name(source) == 'Offline color fixture'
  obs.obs_source_release(source)
  return matches
end

local function update()
  if not requested and current_scene() then
    requested = true
    -- The saved collection has just the test scene and color source. Disconnect
    -- any default desktop or microphone devices before starting the recording.
    for channel = 1, 6 do obs.obs_set_output_source(channel, nil) end
    note('requested')
    obs.obs_frontend_recording_start()
    return
  end
  if obs.obs_frontend_recording_active() then
    local output = obs.obs_frontend_get_recording_output()
    if output ~= nil then
      local frames = obs.obs_output_get_total_frames(output)
      obs.obs_output_release(output)
      note('frames', frames)
    end
    if not stopping then
      local stop = io.open(dir .. 'finish-recording', 'r')
      if stop ~= nil then
        stop:close()
        stopping = true
        obs.obs_frontend_recording_stop()
      end
    end
  end
end

local function event(id)
  if id == obs.OBS_FRONTEND_EVENT_RECORDING_STARTED then note('started') end
  if id == obs.OBS_FRONTEND_EVENT_RECORDING_STOPPED then note('stopped') end
  if id == obs.OBS_FRONTEND_EVENT_RECORDING_PAUSED then note('paused') end
  if id == obs.OBS_FRONTEND_EVENT_STREAMING_STARTED then note('streaming') end
end

function script_load(settings)
  obs.obs_frontend_add_event_callback(event)
  obs.timer_add(update, 500)
end
