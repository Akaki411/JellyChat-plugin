using System;
using System.Collections.Generic;
using System.Globalization;
using Jellyfin.Plugin.JellyChat.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.JellyChat;

public class Plugin : BasePlugin<Configuration.Configuration>, IHasWebPages
{
    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer) : base(applicationPaths, xmlSerializer)
    {
        Instance = this;
    }

    public override string Name => "JellyChat";

    public override Guid Id => Guid.Parse("d3e50ec8-d597-488a-828f-db31d69c095a");

    public static Plugin? Instance { get; private set; }

    public IEnumerable<PluginPageInfo> GetPages()
    {
        yield return new PluginPageInfo
        {
            Name = Name,
            EmbeddedResourcePath = string.Format(
                CultureInfo.InvariantCulture,
                "{0}.configuration.configPage.html",
                GetType().Namespace)
        };
    }
}
