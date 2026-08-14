using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Linq;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyChat.Models;
using Jellyfin.Plugin.JellyChat.Voice;
using MediaBrowser.Controller.Session;
using MediaBrowser.Controller.SyncPlay;
using MediaBrowser.Controller.SyncPlay.Requests;
using MediaBrowser.Model.Session;
using MediaBrowser.Model.SyncPlay;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyChat.Api
{
    [ApiController]
    [Route("SyncPlayChat/Voice")]
    [Authorize]
    public class VoiceController : ControllerBase
    {
        private readonly VoiceRoomManager _voice;
        private readonly ISessionManager _sessionManager;
        private readonly ISyncPlayManager _syncPlayManager;

        public VoiceController(VoiceRoomManager voice, ISessionManager sessionManager, ISyncPlayManager syncPlayManager)
        {
            _voice = voice;
            _sessionManager = sessionManager;
            _syncPlayManager = syncPlayManager;
        }

        [HttpGet("Config")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public ActionResult<object> GetVoiceConfig()
        {
            Configuration.Configuration? config = Plugin.Instance?.Configuration;
            if (config is null)
            {
                return Ok(new { Enabled = false });
            }

            return Ok(new
            {
                Enabled = config.EnableVoiceChat,
                Port = config.WebRtcPort,
                UseVad = config.UseVad,
                OpusBitrate = config.OpusBitrate,
                MaxParticipants = config.MaxParticipants,
                StunServer = config.StunServer
            });
        }

        [HttpPost("Offer")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        [ProducesResponseType(StatusCodes.Status400BadRequest)]
        public async Task<ActionResult<VoiceOfferResponse>> Offer([FromBody, Required] VoiceOfferRequest request)
        {
            Configuration.Configuration? config = Plugin.Instance?.Configuration;
            if (config is null || !config.EnableVoiceChat)
            {
                return BadRequest("Voice chat is disabled.");
            }

            if (request is null || string.IsNullOrWhiteSpace(request.Sdp))
            {
                return BadRequest("Sdp is required.");
            }

            Guid userId = ResolveCurrentUserId();
            if (userId == Guid.Empty)
            {
                return BadRequest("Could not resolve current user id.");
            }

            List<SessionInfo> sessions = _sessionManager.Sessions.ToList();
            SessionInfo? session = ResolveSession(sessions, userId, request.SenderSessionId);
            if (session is null)
            {
                return BadRequest("Current session not found.");
            }

            string userName = string.IsNullOrWhiteSpace(session.UserName) ? "Someone" : session.UserName;

            string? groupId = ResolveGroupId(session, userName);
            if (string.IsNullOrEmpty(groupId))
            {
                return BadRequest("You are not in a SyncPlay group.");
            }

            VoiceCreateResult? result = await _voice
                .CreatePeerAsync(groupId, userId, userName, session.Id, request.Sdp!)
                .ConfigureAwait(false);

            if (result is null)
            {
                return BadRequest("Failed to establish the voice connection.");
            }

            return Ok(new VoiceOfferResponse
            {
                PeerId = result.Value.PeerId,
                Sdp = result.Value.AnswerSdp,
                Slot = result.Value.Slot
            });
        }

        [HttpPost("Leave")]
        [ProducesResponseType(StatusCodes.Status200OK)]
        public ActionResult Leave([FromBody, Required] VoiceLeaveRequest? request)
        {
            if (request is not null && !string.IsNullOrWhiteSpace(request.PeerId))
            {
                _voice.LeavePeer(request.PeerId!);
            }

            return Ok();
        }

        private string? ResolveGroupId(SessionInfo session, string userName)
        {
            List<GroupInfoDto> groups = _syncPlayManager.ListGroups(session, new ListGroupsRequest());
            if (groups.Count == 0)
            {
                return null;
            }

            GroupInfoDto? match = groups.FirstOrDefault(group => group.Participants is not null && group.Participants.Any(p => string.Equals(p, userName, StringComparison.OrdinalIgnoreCase)));
            GroupInfoDto? group = match ?? groups[0];
            return group.GroupId == Guid.Empty ? null : group.GroupId.ToString("N");
        }

        private SessionInfo? ResolveSession(List<SessionInfo> sessions, Guid userId, string? preferredSessionId)
        {
            if (!string.IsNullOrWhiteSpace(preferredSessionId))
            {
                SessionInfo? preferred = sessions.FirstOrDefault(session => string.Equals(session.Id, preferredSessionId, StringComparison.Ordinal) && session.UserId == userId);
                if (preferred is not null)
                {
                    return preferred;
                }
            }

            return sessions
                .Where(session => session.UserId == userId)
                .OrderByDescending(session => session.LastActivityDate)
                .FirstOrDefault();
        }

        private Guid ResolveCurrentUserId()
        {
            string? userIdClaim = User.Claims.FirstOrDefault(claim => string.Equals(claim.Type, "Jellyfin-UserId", StringComparison.OrdinalIgnoreCase))?.Value;
            return Guid.TryParse(userIdClaim, out Guid userId) ? userId : Guid.Empty;
        }
    }
}